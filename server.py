import hashlib
import json
import logging
import math
import os
import re
import socket
import sqlite3
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import OrderedDict
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from fastapi import FastAPI, Header, HTTPException, Request, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

load_dotenv()

logger = logging.getLogger(__name__)
PLACES_PROVIDER = os.getenv("PLACES_PROVIDER", "google").strip().lower() or "google"
GOOGLE_PLACES_API_KEY = os.getenv("GOOGLE_PLACES_API_KEY", "").strip()
BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "site" / "data"
COMMUNITY_REVIEWS_DB = Path(
    os.getenv("COMMUNITY_REVIEWS_DB", str(BASE_DIR / "community_reviews.sqlite3"))
).resolve()
CATEGORIES_PATH = DATA_DIR / "categories.json"
CATEGORIES = json.loads(CATEGORIES_PATH.read_text(encoding="utf-8"))
CATEGORIES_BY_NAME = {category["name"]: category for category in CATEGORIES}
PLACES_CACHE_TTL_SECONDS = 600
PLACES_CACHE_MAX_ENTRIES = 200
PLACES_RATE_LIMIT = 30
PLACES_RATE_WINDOW_SECONDS = 60
GOOGLE_FIELD_MASK = (
    "places.id,places.displayName,places.location,places.formattedAddress,"
    "places.addressComponents,places.nationalPhoneNumber,places.googleMapsUri,places.rating,"
    "places.userRatingCount,places.types,places.primaryType,"
    "places.primaryTypeDisplayName,places.businessStatus,"
    "places.currentOpeningHours.openNow,places.reviews.rating,places.reviews.text,"
    "places.reviews.originalText,"
    "places.reviews.relativePublishTimeDescription,"
    "places.reviews.authorAttribution.displayName,"
    "places.reviews.authorAttribution.uri,places.dineIn,places.takeout,"
    "places.delivery,places.reservable,places.goodForGroups,"
    "places.goodForChildren,places.outdoorSeating,places.servesBeer,"
    "places.servesWine,places.servesVegetarianFood,"
    "places.accessibilityOptions.wheelchairAccessibleEntrance,"
    "places.parkingOptions.freeParkingLot,places.parkingOptions.paidParkingLot,"
    "places.parkingOptions.freeStreetParking,places.parkingOptions.paidStreetParking,"
    "places.parkingOptions.freeGarageParking,places.parkingOptions.paidGarageParking,"
    "places.parkingOptions.valetParking,places.editorialSummary"
)
OVERPASS_ENDPOINT = "https://overpass-api.de/api/interpreter"
OVERPASS_USER_AGENT = "webui-lab-restaurant-search/1.0"

app = FastAPI()
places_cache: OrderedDict[tuple[Any, ...], tuple[float, list[dict[str, Any]]]] = OrderedDict()
places_cache_lock = threading.Lock()
places_rate_limit: dict[str, list[float]] = {}
places_rate_limit_lock = threading.Lock()
community_review_rate_limit: dict[str, list[float]] = {}
community_review_rate_limit_lock = threading.Lock()
COMMUNITY_REVIEW_RATE_LIMIT = 5
COMMUNITY_REVIEW_RATE_WINDOW_SECONDS = 3600


class CommunityReviewPayload(BaseModel):
    place_id: str = Field(alias="placeId", min_length=1, max_length=200)
    restaurant_name: str = Field(alias="restaurantName", min_length=1, max_length=200)
    rating: int = Field(ge=1, le=5)
    text: str = Field(min_length=1, max_length=300)


class CommunityReviewEditPayload(BaseModel):
    rating: int = Field(ge=1, le=5)
    text: str = Field(min_length=1, max_length=300)


def hash_review_owner_token(token: str | None) -> str:
    """驗證評論管理權杖格式並只回傳其雜湊。"""
    if not token or not re.fullmatch(r"[a-f0-9]{64}", token):
        raise HTTPException(status_code=401, detail="無法驗證這則評論的管理權限。")
    return hashlib.sha256(token.encode("ascii")).hexdigest()


def connect_community_reviews_db() -> sqlite3.Connection:
    """建立評論資料庫並確保資料表與索引存在。"""
    COMMUNITY_REVIEWS_DB.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(COMMUNITY_REVIEWS_DB, timeout=5)
    try:
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys = ON")
        connection.execute("PRAGMA busy_timeout = 5000")
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS community_reviews (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                place_id TEXT NOT NULL,
                restaurant_name TEXT NOT NULL,
                rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
                text TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 300),
                created_at TEXT NOT NULL,
                owner_token_hash TEXT,
                updated_at TEXT
            )
            """
        )
        columns = {
            row["name"]
            for row in connection.execute("PRAGMA table_info(community_reviews)")
        }
        if "owner_token_hash" not in columns:
            connection.execute(
                "ALTER TABLE community_reviews ADD COLUMN owner_token_hash TEXT"
            )
        if "updated_at" not in columns:
            connection.execute(
                "ALTER TABLE community_reviews ADD COLUMN updated_at TEXT"
            )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS community_review_owners (
                review_id INTEGER NOT NULL
                    REFERENCES community_reviews(id) ON DELETE CASCADE,
                owner_token_hash TEXT NOT NULL,
                PRIMARY KEY (review_id, owner_token_hash)
            )
            """
        )
        connection.execute(
            """
            INSERT OR IGNORE INTO community_review_owners (review_id, owner_token_hash)
            SELECT id, owner_token_hash
            FROM community_reviews
            WHERE owner_token_hash IS NOT NULL
            """
        )
        connection.execute(
            """
            CREATE INDEX IF NOT EXISTS community_reviews_place_created
            ON community_reviews (place_id, created_at DESC, id DESC)
            """
        )
        connection.commit()
    except sqlite3.Error:
        connection.close()
        raise
    return connection


def is_community_review_rate_limited(client_ip: str, now: float) -> bool:
    """每個來源每小時最多新增五則公開評論，並清除過期計數。"""
    with community_review_rate_limit_lock:
        for ip, timestamps in list(community_review_rate_limit.items()):
            active = [
                stamp for stamp in timestamps
                if now - stamp < COMMUNITY_REVIEW_RATE_WINDOW_SECONDS
            ]
            if active:
                community_review_rate_limit[ip] = active
            else:
                del community_review_rate_limit[ip]

        timestamps = community_review_rate_limit.setdefault(client_ip, [])
        if len(timestamps) >= COMMUNITY_REVIEW_RATE_LIMIT:
            return True
        timestamps.append(now)
        return False


class PlacesProviderError(Exception):
    """代表第三方地圖服務逾時或回傳錯誤。"""


def parse_search_parameters(
    category: str | None,
    lat: str | None,
    lng: str | None,
    radius: str | None,
    veg: str | None,
    veg_mode: str | None = None,
) -> tuple[dict[str, Any], float, float, int, bool, str]:
    """把網址參數檢查成安全、可計算的搜尋條件。"""
    if category not in CATEGORIES_BY_NAME:
        raise HTTPException(status_code=400, detail="餐廳分類不存在。")
    if lat is None or lng is None or radius is None or veg is None:
        raise HTTPException(status_code=400, detail="缺少搜尋位置或篩選參數。")

    try:
        latitude = float(lat)
        longitude = float(lng)
    except (TypeError, ValueError) as error:
        raise HTTPException(status_code=400, detail="座標格式不正確。") from error

    if not math.isfinite(latitude) or not -90 <= latitude <= 90:
        raise HTTPException(status_code=400, detail="緯度必須介於 -90 到 90。")
    if not math.isfinite(longitude) or not -180 <= longitude <= 180:
        raise HTTPException(status_code=400, detail="經度必須介於 -180 到 180。")
    if not re.fullmatch(r"\d+", radius):
        raise HTTPException(status_code=400, detail="搜尋半徑必須是整數。")

    search_radius = int(radius)
    if not 100 <= search_radius <= 10000:
        raise HTTPException(status_code=400, detail="搜尋半徑必須介於 100 到 10000 公尺。")
    if veg not in {"0", "1"}:
        raise HTTPException(status_code=400, detail="素食篩選只能是 0 或 1。")
    if veg_mode is not None and veg_mode not in {"specialty", "include"}:
        raise HTTPException(status_code=400, detail="素食搜尋方式不正確。")

    category_config = CATEGORIES_BY_NAME[category]
    vegetarian_only = veg == "1" or bool(category_config.get("vegetarianOnly"))
    return (
        category_config,
        latitude,
        longitude,
        search_radius,
        vegetarian_only,
        veg_mode or "include",
    )


def is_rate_limited(client_ip: str, now: float) -> bool:
    """每個來源 IP 每分鐘只能呼叫 30 次，並清除過期計數。"""
    with places_rate_limit_lock:
        for ip, timestamps in list(places_rate_limit.items()):
            active = [stamp for stamp in timestamps if now - stamp < PLACES_RATE_WINDOW_SECONDS]
            if active:
                places_rate_limit[ip] = active
            else:
                del places_rate_limit[ip]

        timestamps = places_rate_limit.setdefault(client_ip, [])
        if len(timestamps) >= PLACES_RATE_LIMIT:
            return True
        timestamps.append(now)
        return False


def haversine_distance_meters(
    latitude_a: float,
    longitude_a: float,
    latitude_b: float,
    longitude_b: float,
) -> float:
    """用兩組經緯度計算地表直線距離，結果以公尺表示。"""
    earth_radius_meters = 6_371_000
    lat_a = math.radians(latitude_a)
    lat_b = math.radians(latitude_b)
    lat_delta = math.radians(latitude_b - latitude_a)
    lng_delta = math.radians(longitude_b - longitude_a)
    haversine = (
        math.sin(lat_delta / 2) ** 2
        + math.cos(lat_a) * math.cos(lat_b) * math.sin(lng_delta / 2) ** 2
    )
    return earth_radius_meters * 2 * math.atan2(
        math.sqrt(haversine), math.sqrt(1 - haversine)
    )


def build_map_url(name: str, place_id: str | None, address: str) -> str:
    """產生 Google 地圖搜尋網址，不把第三方資料原封不動傳回前端。"""
    query = urllib.parse.quote(" ".join(part for part in (name, address) if part))
    map_url = f"https://www.google.com/maps/search/?api=1&query={query}"
    if place_id and not place_id.startswith("node/"):
        map_url += "&query_place_id=" + urllib.parse.quote(place_id)
    return map_url


def localized_text(value: Any) -> str:
    if isinstance(value, dict):
        text = value.get("text")
        if isinstance(text, dict):
            text = text.get("text")
        return str(text or "").strip()
    return str(value or "").strip()


def serialize_google_reviews(reviews: Any) -> list[dict[str, Any]]:
    """Expose at most five Google review samples without persisting their content."""
    if not isinstance(reviews, list):
        return []

    serialized: list[dict[str, Any]] = []
    for review in reviews[:5]:
        if not isinstance(review, dict):
            continue
        author = review.get("authorAttribution")
        if not isinstance(author, dict):
            author = {}
        rating = review.get("rating")
        serialized.append({
            "authorName": str(author.get("displayName") or "").strip(),
            "authorUri": str(author.get("uri") or "").strip(),
            "rating": (
                float(rating)
                if isinstance(rating, (int, float))
                and not isinstance(rating, bool)
                and math.isfinite(float(rating))
                and 1 <= float(rating) <= 5
                else None
            ),
            "relativeTime": str(
                review.get("relativePublishTimeDescription") or ""
            ).strip(),
            "text": localized_text(review.get("text"))
                or localized_text(review.get("originalText")),
        })
    return serialized


def extract_locality(place: dict[str, Any]) -> str:
    components = place.get("addressComponents")
    if not isinstance(components, list):
        return ""
    preferred_types = (
        "locality",
        "postal_town",
        "sublocality_level_1",
        "administrative_area_level_3",
        "administrative_area_level_2",
        "administrative_area_level_1",
    )
    for component_type in preferred_types:
        for component in components:
            if not isinstance(component, dict):
                continue
            types = component.get("types")
            if isinstance(types, list) and component_type in types:
                return str(component.get("longText") or component.get("shortText") or "")
    return ""


def extract_structured_info(place: dict[str, Any]) -> dict[str, bool]:
    parking_options = place.get("parkingOptions")
    if not isinstance(parking_options, dict):
        parking_options = {}
    parking_fields = (
        "freeParkingLot",
        "paidParkingLot",
        "freeStreetParking",
        "paidStreetParking",
        "freeGarageParking",
        "paidGarageParking",
        "valetParking",
    )
    accessibility_options = place.get("accessibilityOptions")
    if not isinstance(accessibility_options, dict):
        accessibility_options = {}
    return {
        "dineIn": place.get("dineIn") is True,
        "takeout": place.get("takeout") is True,
        "delivery": place.get("delivery") is True,
        "reservable": place.get("reservable") is True,
        "goodForGroups": place.get("goodForGroups") is True,
        "goodForChildren": place.get("goodForChildren") is True,
        "outdoorSeating": place.get("outdoorSeating") is True,
        "servesBeer": place.get("servesBeer") is True,
        "servesWine": place.get("servesWine") is True,
        "servesVegetarianFood": place.get("servesVegetarianFood") is True,
        "wheelchairAccessibleEntrance": (
            accessibility_options.get("wheelchairAccessibleEntrance") is True
        ),
        "parking": any(parking_options.get(field) is True for field in parking_fields),
    }


def normalized_restaurant(
    place_id: str,
    name: str,
    category_name: str,
    latitude: float,
    longitude: float,
    search_latitude: float,
    search_longitude: float,
    address: str,
    is_vegetarian: bool | None,
    veg_level: str = "unknown",
    rating: float | None = None,
    rating_count: int | None = None,
    place_data: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """將地圖服務資料整理成前端固定使用的餐廳欄位。"""
    place_data = place_data or {}
    opening_hours = place_data.get("currentOpeningHours")
    if not isinstance(opening_hours, dict):
        opening_hours = {}
    return {
        "id": place_id,
        "dataSource": "google" if place_data else "osm",
        "name": name,
        "category": category_name,
        "lat": latitude,
        "lng": longitude,
        "distance": round(haversine_distance_meters(
            search_latitude, search_longitude, latitude, longitude
        )),
        "isVeg": is_vegetarian,
        "vegLevel": veg_level,
        "address": address,
        "rating": rating,
        "ratingCount": rating_count,
        "mapUrl": str(place_data.get("googleMapsUri") or build_map_url(name, place_id, address)),
        "googleMapsUri": str(place_data.get("googleMapsUri") or ""),
        "locality": extract_locality(place_data),
        "primaryTypeDisplayName": localized_text(
            place_data.get("primaryTypeDisplayName")
        ),
        "businessStatus": str(place_data.get("businessStatus") or ""),
        "isOpen": (
            opening_hours.get("openNow")
            if isinstance(opening_hours.get("openNow"), bool)
            else None
        ),
        "editorialSummary": localized_text(place_data.get("editorialSummary")),
        "structuredInfo": extract_structured_info(place_data),
        "reviews": serialize_google_reviews(place_data.get("reviews")),
    }


def classify_vegetarian_level(
    name: str,
    types: list[str],
    serves_vegetarian_food: bool | None,
) -> str:
    """依餐廳類型、名稱和供應資訊統一判斷素食程度。"""
    normalized_name = name.casefold()
    has_specialty_name = any(
        word.casefold() in normalized_name
        for word in ("素", "蔬", "Vegan", "Veggie")
    )
    if (
        "vegetarian_restaurant" in types
        or "vegan_restaurant" in types
        or has_specialty_name
    ):
        return "specialty"
    if serves_vegetarian_food is True:
        return "friendly"
    return "unknown"


def request_json(url: str, payload: dict[str, Any], headers: dict[str, str]) -> Any:
    """用 8 秒逾時送出第三方請求，並在錯誤時避免記錄回應內容。"""
    if headers.get("Content-Type") == "application/x-www-form-urlencoded":
        request_body = urllib.parse.urlencode(payload).encode("utf-8")
    else:
        request_body = json.dumps(payload).encode("utf-8")
    request = urllib.request.Request(
        url,
        data=request_body,
        headers=headers,
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=8) as response:
            data = json.loads(response.read().decode("utf-8"))
            if not isinstance(data, dict):
                raise PlacesProviderError("InvalidResponse")
            return data
    except (
        urllib.error.URLError,
        TimeoutError,
        socket.timeout,
        json.JSONDecodeError,
        UnicodeDecodeError,
    ) as error:
        raise PlacesProviderError(type(error).__name__) from error


def search_google_places(
    category: dict[str, Any],
    latitude: float,
    longitude: float,
    radius: int,
    vegetarian_only: bool,
    veg_mode: str,
) -> list[dict[str, Any]]:
    """呼叫 Google Places (New)，只挑選需要的欄位並略過歇業店家。"""
    if not GOOGLE_PLACES_API_KEY:
        raise HTTPException(status_code=503, detail="Google 餐廳搜尋尚未設定 API Key。")

    payload = {
        "textQuery": category["query"],
        "languageCode": "zh-TW",
        "locationBias": {
            "circle": {
                "center": {"latitude": latitude, "longitude": longitude},
                "radius": radius,
            }
        },
        "maxResultCount": 20,
    }
    google_type = next(iter(category.get("googleTypes", [])), None)
    if google_type in {
        "american_restaurant",
        "barbecue_restaurant",
        "breakfast_restaurant",
        "brunch_restaurant",
        "chinese_restaurant",
        "fast_food_restaurant",
        "indian_restaurant",
        "italian_restaurant",
        "japanese_restaurant",
        "korean_restaurant",
        "thai_restaurant",
        "vegetarian_restaurant",
        "vietnamese_restaurant",
    }:
        payload["includedType"] = google_type
    data = request_json(
        "https://places.googleapis.com/v1/places:searchText",
        payload,
        {
            "Content-Type": "application/json",
            "X-Goog-Api-Key": GOOGLE_PLACES_API_KEY,
            "X-Goog-FieldMask": GOOGLE_FIELD_MASK,
        },
    )

    places = data.get("places", [])
    if not isinstance(places, list):
        raise PlacesProviderError("InvalidResponse")

    results = []
    for place in places:
        if not isinstance(place, dict):
            raise PlacesProviderError("InvalidResponse")
        if place.get("businessStatus") != "OPERATIONAL":
            continue
        types = place.get("types") or []
        if not isinstance(types, list):
            raise PlacesProviderError("InvalidResponse")
        location = place.get("location") or {}
        display_name = place.get("displayName") or {}
        if not isinstance(location, dict) or not isinstance(display_name, dict):
            raise PlacesProviderError("InvalidResponse")
        try:
            place_latitude = float(location.get("latitude"))
            place_longitude = float(location.get("longitude"))
        except (TypeError, ValueError):
            continue
        if (
            not math.isfinite(place_latitude)
            or not math.isfinite(place_longitude)
            or not -90 <= place_latitude <= 90
            or not -180 <= place_longitude <= 180
        ):
            continue
        name = display_name.get("text")
        place_id = place.get("id")
        if not name or not place_id:
            continue
        if not isinstance(name, str):
            continue
        serves_vegetarian_food = place.get("servesVegetarianFood")
        if vegetarian_only and serves_vegetarian_food is False:
            continue
        veg_level = classify_vegetarian_level(
            name, types, serves_vegetarian_food
        )
        if vegetarian_only and veg_mode == "specialty" and veg_level != "specialty":
            continue
        if haversine_distance_meters(
            latitude, longitude, float(place_latitude), float(place_longitude)
        ) > radius:
            continue
        results.append(normalized_restaurant(
            str(place_id),
            name,
            category["name"],
            place_latitude,
            place_longitude,
            latitude,
            longitude,
            str(place.get("formattedAddress") or ""),
            True if veg_level in {"specialty", "friendly"} else None,
            veg_level,
            rating=(
                float(place["rating"])
                if isinstance(place.get("rating"), (int, float))
                and math.isfinite(float(place["rating"]))
                else None
            ),
            rating_count=(
                int(place["userRatingCount"])
                if isinstance(place.get("userRatingCount"), int)
                and place["userRatingCount"] >= 0
                else None
            ),
            place_data=place,
        ))
    return sorted(results, key=lambda restaurant: restaurant["distance"])[:20]


def search_openstreetmap(
    category: dict[str, Any],
    latitude: float,
    longitude: float,
    radius: int,
    vegetarian_only: bool,
    veg_mode: str,
) -> list[dict[str, Any]]:
    """透過 Overpass 搜尋附近餐廳節點，並按分類和素食標籤篩選。"""
    query = (
        "[out:json][timeout:8];"
        f"node(around:{radius},{latitude},{longitude})"
        '[amenity~"^(restaurant|fast_food|cafe)$"];out body;'
    )
    data = request_json(
        OVERPASS_ENDPOINT,
        {"data": query},
        {
            "Content-Type": "application/x-www-form-urlencoded",
            "User-Agent": OVERPASS_USER_AGENT,
        },
    )

    elements = data.get("elements", [])
    if not isinstance(elements, list):
        raise PlacesProviderError("InvalidResponse")
    cuisine_filter = {value.lower() for value in category.get("osmCuisine", [])}
    results = []
    for element in elements:
        if not isinstance(element, dict):
            raise PlacesProviderError("InvalidResponse")
        tags = element.get("tags") or {}
        if not isinstance(tags, dict):
            raise PlacesProviderError("InvalidResponse")
        cuisines = {
            value.strip().lower()
            for value in str(tags.get("cuisine", "")).split(";")
            if value.strip()
        }
        if cuisine_filter and not cuisine_filter.intersection(cuisines):
            continue
        diet_vegetarian = tags.get("diet:vegetarian")
        diet_vegan = tags.get("diet:vegan")
        is_explicitly_non_vegetarian = (
            diet_vegetarian == "no" or diet_vegan == "no"
        )
        if vegetarian_only and is_explicitly_non_vegetarian:
            continue
        types = (
            ["vegetarian_restaurant"]
            if cuisines.intersection({"vegetarian", "vegan"})
            else []
        )
        veg_level = classify_vegetarian_level(
            str(tags.get("name") or ""),
            types,
            diet_vegetarian == "yes" or diet_vegan == "yes",
        )
        if vegetarian_only and veg_mode == "specialty" and veg_level != "specialty":
            continue
        try:
            place_latitude = float(element["lat"])
            place_longitude = float(element["lon"])
        except (KeyError, TypeError, ValueError):
            continue
        if (
            not math.isfinite(place_latitude)
            or not math.isfinite(place_longitude)
            or not -90 <= place_latitude <= 90
            or not -180 <= place_longitude <= 180
        ):
            continue
        name = tags.get("name")
        if not name:
            continue
        address = " ".join(
            str(tags[key])
            for key in ("addr:city", "addr:district", "addr:street", "addr:housenumber")
            if tags.get(key)
        )
        place_id = f"node/{element.get('id')}"
        results.append(normalized_restaurant(
            place_id,
            str(name),
            category["name"],
            place_latitude,
            place_longitude,
            latitude,
            longitude,
            address,
            True if veg_level in {"specialty", "friendly"} else None,
            veg_level,
        ))
    return sorted(results, key=lambda restaurant: restaurant["distance"])[:20]


@app.get("/api/places/search")
def search_places_by_text(request: Request, q: str | None = None) -> dict[str, Any]:
    """透過後端 Google Places API 搜尋店名，避免將 API Key 暴露給瀏覽器。"""
    query = (q or "").strip()
    if not 2 <= len(query) <= 100:
        raise HTTPException(status_code=400, detail="請輸入 2 到 100 個字元的店名或地區。")
    client_ip = request.client.host if request.client else "unknown"
    if is_rate_limited(client_ip, time.monotonic()):
        raise HTTPException(status_code=429, detail="搜尋次數已達上限，請稍後再試。")
    if not GOOGLE_PLACES_API_KEY:
        raise HTTPException(status_code=503, detail="Google 餐廳搜尋尚未設定 API Key。")

    try:
        data = request_json(
            "https://places.googleapis.com/v1/places:searchText",
            {"textQuery": query, "maxResultCount": 8, "languageCode": "zh-TW"},
            {
                "Content-Type": "application/json",
                "X-Goog-Api-Key": GOOGLE_PLACES_API_KEY,
                "X-Goog-FieldMask": (
                    GOOGLE_FIELD_MASK
                ),
            },
        )
    except PlacesProviderError as error:
        logger.warning("Google 店名搜尋失敗：error_type=%s", str(error))
        raise HTTPException(
            status_code=502,
            detail="Google 搜尋服務暫時無法使用，請稍後重試。",
        ) from error

    places = data.get("places", [])
    if not isinstance(places, list):
        raise HTTPException(status_code=502, detail="Google 搜尋回傳的資料格式不正確。")

    results = []
    for place in places:
        if not isinstance(place, dict) or place.get("businessStatus") == "CLOSED_PERMANENTLY":
            continue
        display_name = place.get("displayName") or {}
        if not isinstance(display_name, dict):
            continue
        name = display_name.get("text")
        place_id = place.get("id")
        if not isinstance(name, str) or not name.strip() or not isinstance(place_id, str):
            continue
        rating = place.get("rating")
        rating_count = place.get("userRatingCount")
        serves_vegetarian_food = place.get("servesVegetarianFood")
        opening_hours = place.get("currentOpeningHours")
        if not isinstance(opening_hours, dict):
            opening_hours = {}
        results.append({
            "name": name.strip(),
            "dataSource": "google",
            "address": str(place.get("formattedAddress") or ""),
            "phone": str(place.get("nationalPhoneNumber") or ""),
            "rating": (
                float(rating)
                if isinstance(rating, (int, float)) and math.isfinite(float(rating))
                else None
            ),
            "ratingCount": (
                rating_count
                if isinstance(rating_count, int) and rating_count >= 0
                else None
            ),
            "vegetarian": serves_vegetarian_food if isinstance(serves_vegetarian_food, bool) else None,
            "mapUrl": str(place.get("googleMapsUri") or build_map_url(
                name.strip(), place_id, str(place.get("formattedAddress") or "")
            )),
            "googleMapsUri": str(place.get("googleMapsUri") or ""),
            "locality": extract_locality(place),
            "primaryTypeDisplayName": localized_text(
                place.get("primaryTypeDisplayName")
            ),
            "businessStatus": str(place.get("businessStatus") or ""),
            "isOpen": (
                opening_hours.get("openNow")
                if isinstance(opening_hours.get("openNow"), bool)
                else None
            ),
            "editorialSummary": localized_text(place.get("editorialSummary")),
            "structuredInfo": extract_structured_info(place),
            "reviews": serialize_google_reviews(place.get("reviews")),
        })
    return {"places": results}


@app.get("/api/restaurants")
def get_restaurants(
    request: Request,
    category: str | None = None,
    lat: str | None = None,
    lng: str | None = None,
    radius: str | None = None,
    veg: str | None = None,
    vegMode: str | None = None,
) -> dict[str, Any]:
    """驗證搜尋條件與限流；Google 即時查詢，僅快取 OpenStreetMap 結果。"""
    client_ip = request.client.host if request.client else "unknown"
    if is_rate_limited(client_ip, time.monotonic()):
        raise HTTPException(status_code=429, detail="搜尋次數已達上限，請稍後再試。")

    (
        category_config,
        latitude,
        longitude,
        search_radius,
        vegetarian_only,
        vegetarian_mode,
    ) = (
        parse_search_parameters(category, lat, lng, radius, veg, vegMode)
    )
    cache_key = (
        category_config["name"],
        round(latitude, 3),
        round(longitude, 3),
        search_radius,
        vegetarian_only,
        vegetarian_mode if vegetarian_only else "not-vegetarian-search",
    )
    if PLACES_PROVIDER not in {"google", "osm"}:
        raise HTTPException(status_code=503, detail="餐廳搜尋服務的資料來源設定不正確。")

    if PLACES_PROVIDER == "osm":
        now = time.monotonic()
        with places_cache_lock:
            cached = places_cache.get(cache_key)
            if cached and now - cached[0] < PLACES_CACHE_TTL_SECONDS:
                places_cache.move_to_end(cache_key)
                logger.info("餐廳搜尋快取命中：category=%s radius=%s", category, search_radius)
                return {"restaurants": cached[1], "usedRadius": search_radius}
            if cached:
                del places_cache[cache_key]

    try:
        if PLACES_PROVIDER == "google":
            restaurants = search_google_places(
                category_config,
                latitude,
                longitude,
                search_radius,
                vegetarian_only,
                vegetarian_mode,
            )
        else:
            restaurants = search_openstreetmap(
                category_config,
                latitude,
                longitude,
                search_radius,
                vegetarian_only,
                vegetarian_mode,
            )
    except HTTPException:
        raise
    except PlacesProviderError as error:
        logger.warning(
            "餐廳搜尋第三方服務失敗：provider=%s error_type=%s",
            PLACES_PROVIDER,
            str(error),
        )
        raise HTTPException(
            status_code=502,
            detail="餐廳搜尋服務暫時無法使用，請稍後重試。",
        ) from error

    if PLACES_PROVIDER == "osm":
        with places_cache_lock:
            places_cache[cache_key] = (time.monotonic(), restaurants)
            places_cache.move_to_end(cache_key)
            while len(places_cache) > PLACES_CACHE_MAX_ENTRIES:
                places_cache.popitem(last=False)
    return {"restaurants": restaurants, "usedRadius": search_radius}


@app.get("/api/community-reviews")
def get_community_reviews(placeId: str | None = None) -> dict[str, Any]:
    """讀取所有訪客都看得到的店家短評。"""
    place_id = (placeId or "").strip()
    if not place_id or len(place_id) > 200 or any(ord(char) < 32 for char in place_id):
        raise HTTPException(status_code=400, detail="店家識別資料不正確。")

    with closing(connect_community_reviews_db()) as connection:
        rows = connection.execute(
            """
            SELECT id, restaurant_name, rating, text, created_at, updated_at
            FROM community_reviews
            WHERE place_id = ?
            ORDER BY created_at DESC, id DESC
            LIMIT 100
            """,
            (place_id,),
        ).fetchall()
    return {
        "reviews": [
            {
                "id": row["id"],
                "restaurantName": row["restaurant_name"],
                "author": "匿名使用者",
                "rating": row["rating"],
                "text": row["text"],
                "createdAt": row["created_at"],
                "updatedAt": row["updated_at"],
            }
            for row in rows
        ]
    }


@app.get("/api/community-reviews/mine")
def get_my_community_reviews(
    response: Response,
    review_owner_token: str | None = Header(default=None, alias="X-Review-Owner-Token"),
) -> dict[str, Any]:
    """列出由目前瀏覽器評論管理權杖建立的公開評論。"""
    response.headers["Cache-Control"] = "no-store"
    token_hash = hash_review_owner_token(review_owner_token)
    with closing(connect_community_reviews_db()) as connection:
        rows = connection.execute(
            """
            SELECT r.id, r.place_id, r.restaurant_name, r.rating, r.text,
                   r.created_at, r.updated_at
            FROM community_reviews AS r
            JOIN community_review_owners AS o ON o.review_id = r.id
            WHERE o.owner_token_hash = ?
            ORDER BY r.created_at DESC, r.id DESC
            """,
            (token_hash,),
        ).fetchall()
    return {
        "reviews": [
            {
                "id": row["id"],
                "placeId": row["place_id"],
                "restaurantName": row["restaurant_name"],
                "author": "匿名使用者",
                "rating": row["rating"],
                "text": row["text"],
                "createdAt": row["created_at"],
                "updatedAt": row["updated_at"],
            }
            for row in rows
        ]
    }


@app.post("/api/community-reviews", status_code=201)
def create_community_review(
    payload: CommunityReviewPayload,
    request: Request,
    review_owner_token: str | None = Header(default=None, alias="X-Review-Owner-Token"),
) -> dict[str, Any]:
    """儲存公開短評；內容會對所有網站訪客顯示。"""
    token_hash = hash_review_owner_token(review_owner_token)
    place_id = payload.place_id.strip()
    restaurant_name = payload.restaurant_name.strip()
    text = payload.text.strip()
    if (
        not place_id
        or len(place_id) > 200
        or any(ord(char) < 32 for char in place_id)
        or not restaurant_name
        or len(restaurant_name) > 200
        or not text
    ):
        raise HTTPException(status_code=400, detail="請檢查店家名稱與評論內容。")

    client_ip = request.client.host if request.client else "unknown"
    if is_community_review_rate_limited(client_ip, time.monotonic()):
        raise HTTPException(status_code=429, detail="評論送出次數已達上限，請稍後再試。")

    created_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
    with closing(connect_community_reviews_db()) as connection:
        cursor = connection.execute(
            """
            INSERT INTO community_reviews
                (place_id, restaurant_name, rating, text, created_at, owner_token_hash)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (place_id, restaurant_name, payload.rating, text, created_at, token_hash),
        )
        review_id = cursor.lastrowid
        connection.execute(
            """
            INSERT INTO community_review_owners (review_id, owner_token_hash)
            VALUES (?, ?)
            """,
            (review_id, token_hash),
        )
        connection.commit()

    return {
        "review": {
            "id": review_id,
            "restaurantName": restaurant_name,
            "author": "匿名使用者",
            "rating": payload.rating,
            "text": text,
            "createdAt": created_at,
            "updatedAt": None,
        }
    }


@app.put("/api/community-reviews/{review_id}")
def update_community_review(
    review_id: int,
    payload: CommunityReviewEditPayload,
    review_owner_token: str | None = Header(default=None, alias="X-Review-Owner-Token"),
) -> dict[str, Any]:
    """只允許持有原作者管理權杖者修改評論。"""
    token_hash = hash_review_owner_token(review_owner_token)
    text = payload.text.strip()
    if not text:
        raise HTTPException(status_code=400, detail="請輸入評論內容。")

    updated_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
    with closing(connect_community_reviews_db()) as connection:
        cursor = connection.execute(
            """
            UPDATE community_reviews
            SET rating = ?, text = ?, updated_at = ?
            WHERE id = ? AND EXISTS (
                SELECT 1
                FROM community_review_owners
                WHERE review_id = community_reviews.id AND owner_token_hash = ?
            )
            """,
            (payload.rating, text, updated_at, review_id, token_hash),
        )
        if cursor.rowcount != 1:
            raise HTTPException(status_code=404, detail="找不到可編輯的評論。")
        connection.commit()
        row = connection.execute(
            """
            SELECT id, place_id, restaurant_name, rating, text, created_at, updated_at
            FROM community_reviews
            WHERE id = ?
            """,
            (review_id,),
        ).fetchone()

    return {
        "review": {
            "id": row["id"],
            "placeId": row["place_id"],
            "restaurantName": row["restaurant_name"],
            "author": "匿名使用者",
            "rating": row["rating"],
            "text": row["text"],
            "createdAt": row["created_at"],
            "updatedAt": row["updated_at"],
        }
    }


@app.delete("/api/community-reviews/{review_id}", status_code=204)
def delete_community_review(
    review_id: int,
    review_owner_token: str | None = Header(default=None, alias="X-Review-Owner-Token"),
) -> None:
    """只允許持有原作者管理權杖者刪除評論。"""
    token_hash = hash_review_owner_token(review_owner_token)
    with closing(connect_community_reviews_db()) as connection:
        cursor = connection.execute(
            """
            DELETE FROM community_reviews
            WHERE id = ? AND EXISTS (
                SELECT 1
                FROM community_review_owners
                WHERE review_id = community_reviews.id AND owner_token_hash = ?
            )
            """,
            (review_id, token_hash),
        )
        if cursor.rowcount != 1:
            raise HTTPException(status_code=404, detail="找不到可刪除的評論。")
        connection.commit()


app.mount("/css", StaticFiles(directory=str(BASE_DIR / "css")), name="css")
app.mount("/js", StaticFiles(directory=str(BASE_DIR / "js")), name="js")
app.mount("/data", StaticFiles(directory=str(DATA_DIR)), name="data")
app.mount("/", StaticFiles(directory=str(BASE_DIR / "html"), html=True), name="site")

/* 這個檔案只負責呼叫本站 API，並在沒有結果時逐步擴大搜尋範圍。 */
function restaurantApiError(status, message) {
  var error = new Error(message);
  error.status = status;
  return error;
}

function fetchRestaurantsAtRadius(options, radius) {
  var params = new URLSearchParams({
    category: options.category,
    lat: String(options.lat),
    lng: String(options.lng),
    radius: String(radius),
    veg: options.vegOnly ? '1' : '0',
    vegMode: options.vegMode || 'include'
  });

  return fetch('api/restaurants?' + params.toString(), {
    headers: { Accept: 'application/json' }
  }).then(function (response) {
    return response.json().catch(function () {
      throw restaurantApiError(response.status, '搜尋服務回傳的資料無法讀取，請重試。');
    }).then(function (body) {
      if (!response.ok) {
        throw restaurantApiError(
          response.status,
          body.detail || '餐廳搜尋失敗，請稍後重試。'
        );
      }
      if (!body || !Array.isArray(body.restaurants)) {
        throw restaurantApiError(response.status, '搜尋服務回傳的資料格式不正確。');
      }
      return {
        restaurants: body.restaurants,
        usedRadius: Number(body.usedRadius) || radius
      };
    });
  }).catch(function (error) {
    if (error.status) {
      throw error;
    }
    throw restaurantApiError(0, '網路連線失敗，請檢查網路後重試。');
  });
}

// 先查原本半徑；沒有結果才依序查兩倍、三倍，最大不超過十公里。
function searchRestaurants(options) {
  var originalRadius = Number(options.radius);
  var radii = [originalRadius];
  var doubledRadius = Math.min(originalRadius * 2, 10000);
  var tripledRadius = Math.min(originalRadius * 3, 10000);

  if (doubledRadius > originalRadius) {
    radii.push(doubledRadius);
  }
  if (tripledRadius > originalRadius && radii.indexOf(tripledRadius) === -1) {
    radii.push(tripledRadius);
  }

  function searchAt(index) {
    return fetchRestaurantsAtRadius(options, radii[index]).then(function (result) {
      if (result.restaurants.length || index === radii.length - 1) {
        result.requestedRadius = originalRadius;
        return result;
      }
      return searchAt(index + 1);
    });
  }

  return searchAt(0);
}

function searchGoogleRestaurants(query) {
  var normalizedQuery = String(query || '').trim();

  if (normalizedQuery.length < 2 || normalizedQuery.length > 100) {
    return Promise.reject(restaurantApiError(
      400,
      '請輸入 2 到 100 個字元的店名或地區。'
    ));
  }
  return fetch('api/places/search?q=' + encodeURIComponent(normalizedQuery), {
    headers: { Accept: 'application/json' }
  }).then(function (response) {
    return response.json().catch(function () {
      throw restaurantApiError(response.status, 'Google 搜尋服務回傳的資料無法讀取。');
    }).then(function (body) {
      if (!response.ok) {
        throw restaurantApiError(
          response.status,
          body.detail || 'Google 搜尋失敗，請稍後重試。'
        );
      }
      if (!body || !Array.isArray(body.places)) {
        throw restaurantApiError(response.status, 'Google 搜尋回傳的資料格式不正確。');
      }
      return body.places;
    });
  }).catch(function (error) {
    if (error.status) {
      throw error;
    }
    throw restaurantApiError(0, '網路連線失敗，請檢查網路後重試。');
  });
}

function fetchCommunityReviews(placeId) {
  var normalizedPlaceId = String(placeId || '').trim();
  if (!normalizedPlaceId) {
    return Promise.reject(restaurantApiError(400, '店家識別資料不正確。'));
  }

  return fetch(
    'api/community-reviews?placeId=' + encodeURIComponent(normalizedPlaceId),
    { cache: 'no-store', headers: { Accept: 'application/json' } }
  ).then(function (response) {
    return response.json().catch(function () {
      throw restaurantApiError(response.status, '公開評論服務回傳的資料無法讀取。');
    }).then(function (body) {
      if (!response.ok) {
        throw restaurantApiError(
          response.status,
          typeof body.detail === 'string'
            ? body.detail
            : '公開評論載入失敗，請稍後重試。'
        );
      }
      if (!body || !Array.isArray(body.reviews)) {
        throw restaurantApiError(response.status, '公開評論服務回傳的資料格式不正確。');
      }
      return body.reviews;
    });
  }).catch(function (error) {
    if (error.status) {
      throw error;
    }
    throw restaurantApiError(0, '無法連線到公開評論服務，請檢查網路後重試。');
  });
}

function getCommunityReviewOwnerToken() {
  var storageKey = 'foodDemo4-review-owner-token';
  var token;
  var bytes;
  var tokenParts;

  try {
    token = localStorage.getItem(storageKey);
  } catch (error) {
    console.error('讀取評論管理憑證失敗。', error);
    return Promise.reject(new Error('無法讀取評論管理憑證，請檢查瀏覽器儲存設定。'));
  }
  if (token) return Promise.resolve(token);
  if (!window.crypto || !window.crypto.getRandomValues) {
    return Promise.reject(new Error('瀏覽器無法安全建立評論管理憑證，請更新瀏覽器後重試。'));
  }

  bytes = new Uint8Array(32);
  window.crypto.getRandomValues(bytes);
  tokenParts = Array.prototype.map.call(bytes, function (byte) {
    return byte.toString(16).padStart(2, '0');
  });
  token = tokenParts.join('');
  try {
    localStorage.setItem(storageKey, token);
  } catch (error) {
    console.error('儲存評論管理憑證失敗。', error);
    return Promise.reject(new Error('無法保存評論管理憑證，請檢查瀏覽器儲存設定。'));
  }
  return Promise.resolve(token);
}

function communityReviewOwnerHeaders(token) {
  return {
    Accept: 'application/json',
    'X-Review-Owner-Token': token
  };
}

function parseCommunityReviewResponse(response, fallbackMessage) {
  return response.json().catch(function () {
    throw restaurantApiError(response.status, fallbackMessage);
  }).then(function (body) {
    if (!response.ok) {
      throw restaurantApiError(
        response.status,
        typeof body.detail === 'string' ? body.detail : fallbackMessage
      );
    }
    return body;
  });
}

function submitCommunityReview(review) {
  return getCommunityReviewOwnerToken().then(function (token) {
    var headers = communityReviewOwnerHeaders(token);
    headers['Content-Type'] = 'application/json';
    return fetch('api/community-reviews', {
      method: 'POST',
      headers: headers,
      body: JSON.stringify(review)
    }).then(function (response) {
      return parseCommunityReviewResponse(response, '評論送出失敗，請稍後重試。');
    }).then(function (body) {
      if (!body || !body.review) {
        throw restaurantApiError(0, '評論服務回傳的資料格式不正確。');
      }
      return body.review;
    });
  }).catch(function (error) {
    if (error.status) {
      throw error;
    }
    throw restaurantApiError(0, '無法連線到評論服務，請檢查網路後重試。');
  });
}

function fetchMyCommunityReviews() {
  return getCommunityReviewOwnerToken().then(function (token) {
    return fetch('api/community-reviews/mine', {
      cache: 'no-store',
      headers: communityReviewOwnerHeaders(token)
    }).then(function (response) {
      return parseCommunityReviewResponse(response, '我的評論載入失敗，請稍後重試。');
    }).then(function (body) {
      if (!body || !Array.isArray(body.reviews)) {
        throw restaurantApiError(0, '我的評論服務回傳的資料格式不正確。');
      }
      return body.reviews;
    });
  }).catch(function (error) {
    if (error.status) throw error;
    throw restaurantApiError(0, error.message || '無法連線到評論服務，請檢查網路後重試。');
  });
}

function updateCommunityReview(reviewId, update) {
  return getCommunityReviewOwnerToken().then(function (token) {
    var headers = communityReviewOwnerHeaders(token);
    headers['Content-Type'] = 'application/json';
    return fetch('api/community-reviews/' + encodeURIComponent(reviewId), {
      method: 'PUT',
      headers: headers,
      body: JSON.stringify(update)
    }).then(function (response) {
      return parseCommunityReviewResponse(response, '評論修改失敗，請稍後重試。');
    }).then(function (body) {
      if (!body || !body.review) {
        throw restaurantApiError(0, '評論服務回傳的資料格式不正確。');
      }
      return body.review;
    });
  }).catch(function (error) {
    if (error.status) throw error;
    throw restaurantApiError(0, error.message || '無法連線到評論服務，請檢查網路後重試。');
  });
}

function deleteCommunityReview(reviewId) {
  return getCommunityReviewOwnerToken().then(function (token) {
    return fetch('api/community-reviews/' + encodeURIComponent(reviewId), {
      method: 'DELETE',
      headers: communityReviewOwnerHeaders(token)
    }).then(function (response) {
      if (!response.ok) {
        return parseCommunityReviewResponse(response, '評論刪除失敗，請稍後重試。');
      }
      return null;
    });
  }).catch(function (error) {
    if (error.status) throw error;
    throw restaurantApiError(0, error.message || '無法連線到評論服務，請檢查網路後重試。');
  });
}

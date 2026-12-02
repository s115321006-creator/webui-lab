/* 這個檔案負責搜尋流程、結果卡片、錯誤狀態和本機餐廳合併。 */
var lastRestaurantSearch = null;
var restaurantSearchInProgress = false;
var restaurantResults = [];
var visibleRestaurantResults = [];
var restaurantUsedRadius = null;
var restaurantSortMode = 'distance';
var restaurantFavoritesOnly = false;
var restaurantOpenOnly = false;
var restaurantMap = null;
var restaurantMapTiles = null;
var alternateVegetarianSearch = null;
var activeRestaurantDetailId = null;
var personalEditorReturnScreen = 'my-restaurants';
var communityReviewSubmissionInProgress = false;
var activePersonalRating = 0;


function setRestaurantSearchState(state, message) {
  // 只切換 HTML 元件的顯示狀態，外觀統一交給 CSS。
  setHidden('restaurant-loading', state !== 'loading');
  setHidden('restaurant-error', state !== 'error');
  setHidden('restaurant-empty', state !== 'empty');
  setHidden('restaurant-list', state !== 'results');
  setHidden('restaurant-retry', state !== 'error');
  if (message) {
    $('#restaurant-error-message').textContent = message;
  }
}

function isRestaurantBlacklisted(restaurant) {
  // 黑名單留在本機比對，不會隨搜尋請求送到後端。
  return S.bl.some(function (entry) {
    if (typeof entry === 'string') {
      return entry === restaurant.name;
    }
    return Boolean(entry && (
      entry.id === restaurant.id || getListEntryName(entry) === restaurant.name
    ));
  });
}

function isRestaurantFavorite(restaurant) {
  return S.fav.some(function (entry) {
    if (typeof entry === 'string') {
      return entry === restaurant.name;
    }
    return Boolean(entry && (
      entry.id === restaurant.id || getListEntryName(entry) === restaurant.name
    ));
  });
}

function localRestaurantsForCategory(category, vegOnly) {
  var restaurantIndices = [];

  // 自訂餐廳只會併入與轉盤結果類型相符的搜尋結果。
  return S.custR.filter(function (restaurant) {
    var restaurantTypes = Array.isArray(restaurant.types)
      ? restaurant.types
      : [restaurant.type];
    var matchesCategory = restaurantTypes.indexOf(category) !== -1 &&
      (!vegOnly || restaurant.vegetarian);
    if (matchesCategory) {
      restaurantIndices.push(S.custR.indexOf(restaurant));
    }
    return matchesCategory;
  }).map(function (restaurant, index) {
    return {
      id: 'custom-' + restaurantIndices[index] + '-' + restaurant.name,
      name: restaurant.name,
      category: category,
      lat: null,
      lng: null,
      distance: null,
      isVeg: restaurant.vegetarian ? true : null,
      vegLevel: restaurant.vegetarian ? 'friendly' : 'unknown',
      address: restaurant.address,
      tags: Array.isArray(restaurant.tags) ? restaurant.tags : [],
      rating: null,
      ratingCount: null,
      mapUrl: 'https://www.google.com/maps/search/?api=1&query=' +
        encodeURIComponent([restaurant.name, restaurant.address].join(' '))
    };
  });
}

function appendTextElement(parent, tagName, className, text) {
  var element = document.createElement(tagName);
  element.className = className;
  element.textContent = text;
  parent.appendChild(element);
  return element;
}

function getRestaurantPersonal(restaurantId) {
  var personal = S.personal[String(restaurantId)];
  return personal && typeof personal === 'object' ? personal : {};
}

function getPersonalRestaurantSnapshot(restaurant) {
  return {
    id: String(restaurant.id),
    name: restaurant.name,
    type: restaurant.category || '',
    address: restaurant.address || '',
    mapUrl: restaurant.mapUrl ||
      'https://www.google.com/maps/search/?api=1&query=' +
        encodeURIComponent([restaurant.name, restaurant.address].join(' '))
  };
}

function getStructuredInfoItems(restaurant) {
  var info = restaurant.structuredInfo || {};
  var items = [
    ['dineIn', '🍽️ 內用'],
    ['takeout', '🥡 外帶'],
    ['delivery', '🛵 外送'],
    ['reservable', '📅 可訂位'],
    ['goodForGroups', '👥 適合團體'],
    ['goodForChildren', '👨‍👩‍👧‍👦 適合帶小孩'],
    ['outdoorSeating', '🌳 戶外座位'],
    ['servesBeer', '🍺 提供啤酒'],
    ['servesWine', '🍷 提供葡萄酒'],
    ['servesVegetarianFood', '🥬 素食選項'],
    ['wheelchairAccessibleEntrance', '♿ 無障礙入口'],
    ['parking', '🅿️ 停車']
  ];
  return items.filter(function (item) {
    return info[item[0]] === true;
  }).map(function (item) {
    return item[1];
  });
}

function safeHttpsUrl(value) {
  return typeof value === 'string' && /^https:\/\/[^/]+/i.test(value)
    ? value
    : '';
}

function setGoogleAttribution(elementId, url, prefix) {
  var element = $('#' + elementId);
  var link;
  element.textContent = '';
  if (prefix) {
    element.appendChild(document.createTextNode(prefix));
  }
  link = document.createElement('a');
  link.href = safeHttpsUrl(url) || 'https://maps.google.com/';
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = 'Google Maps';
  element.appendChild(link);
}

function getRestaurantPlaceType(restaurant) {
  var categoryTypes = {
    '台式': '台式餐廳',
    '日式': '日式餐廳',
    '韓式': '韓式餐廳',
    '義式': '義式餐廳',
    '美式': '美式餐廳',
    '泰式': '泰式餐廳',
    '越式': '越式餐廳',
    '港式': '港式餐廳',
    '火鍋': '火鍋店',
    '燒烤': '燒烤店',
    '速食': '速食店',
    '鹽酥雞': '鹽酥雞店',
    '滷味': '滷味店',
    '健康餐': '健康餐店',
    '超商': '便利商店',
    '蔬食料理': '蔬食餐廳',
    '中式': '中式餐廳',
    '咖哩': '咖哩餐廳',
    '早午餐': '早午餐店'
  };
  return restaurant.primaryTypeDisplayName ||
    categoryTypes[restaurant.category] ||
    restaurant.category ||
    '餐廳';
}

function getRestaurantIntroduction(restaurant) {
  var structuredInfo = restaurant.structuredInfo || {};
  var placeType = getRestaurantPlaceType(restaurant);
  var services = [];
  var sentences = [];
  var location = restaurant.locality;

  if (restaurant.editorialSummary) {
    return {
      text: restaurant.editorialSummary,
      source: 'editorial'
    };
  }

  if (location) {
    sentences.push('位於' + location + '的' + placeType);
  } else {
    sentences.push(placeType);
    if (restaurant.address) sentences.push('地址：' + restaurant.address);
  }
  if (structuredInfo.dineIn) services.push('內用');
  if (structuredInfo.takeout) services.push('外帶');
  if (structuredInfo.delivery) services.push('外送');
  if (services.length) {
    sentences.push('提供' + services.join('、'));
  }
  if (restaurant.businessStatus === 'CLOSED_TEMPORARILY') {
    sentences.push('目前暫停營業');
  } else if (restaurant.businessStatus === 'CLOSED_PERMANENTLY') {
    sentences.push('已永久歇業');
  } else if (typeof restaurant.isOpen === 'boolean') {
    sentences.push(restaurant.isOpen ? '目前營業中' : '目前休息中');
  }

  return {
    text: sentences.join('，') + '。',
    source: 'template'
  };
}

function renderGoogleReviews(restaurant) {
  var list = $('#google-reviews-list');
  var reviews = Array.isArray(restaurant.reviews) ? restaurant.reviews.slice(0, 5) : [];

  list.textContent = '';
  reviews.forEach(function (review) {
    if (!review || typeof review !== 'object') return;
    var item = document.createElement('li');
    var heading = document.createElement('div');
    var author;
    var rating;
    var time;
    var text;
    var authorUri = safeHttpsUrl(review.authorUri);

    item.className = 'google-review';
    heading.className = 'google-review-heading';
    author = document.createElement(authorUri ? 'a' : 'span');
    author.className = 'google-review-author';
    author.textContent = review.authorName || '作者資料未提供';
    if (authorUri) {
      author.href = authorUri;
      author.target = '_blank';
      author.rel = 'noopener noreferrer';
    }
    heading.appendChild(author);

    if (Number.isFinite(review.rating)) {
      rating = document.createElement('span');
      rating.className = 'google-review-rating';
      rating.setAttribute('aria-label', review.rating + ' 顆星');
      rating.textContent = '★'.repeat(Math.round(review.rating)) +
        '☆'.repeat(5 - Math.round(review.rating));
      heading.appendChild(rating);
    }
    if (review.relativeTime) {
      time = document.createElement('span');
      time.className = 'google-review-time';
      time.textContent = review.relativeTime;
      heading.appendChild(time);
    }
    item.appendChild(heading);

    if (review.text) {
      text = document.createElement('p');
      text.className = 'google-review-text';
      text.textContent = review.text;
      item.appendChild(text);
    }
    list.appendChild(item);
  });

  setHidden('google-reviews-card', reviews.length === 0);
}

function renderCommunityReviews(reviews) {
  var list = $('#community-reviews-list');
  var state = $('#community-reviews-state');
  var i;
  var item;
  var rating;
  var text;
  var heading;
  var author;
  var date;
  var edited;

  list.textContent = '';
  if (!reviews.length) {
    state.textContent = '目前還沒有公開評論。';
    return;
  }
  state.textContent = '';

  for (i = 0; i < reviews.length; i += 1) {
    item = document.createElement('li');
    item.className = 'restaurant-comment';
    heading = document.createElement('div');
    heading.className = 'community-review-heading';
    rating = document.createElement('strong');
    rating.textContent = Array(Number(reviews[i].rating) + 1).join('★');
    rating.setAttribute('aria-label', Number(reviews[i].rating) + ' 顆星');
    heading.appendChild(rating);
    author = document.createElement('span');
    author.className = 'community-review-author';
    author.textContent = reviews[i].author || '匿名使用者';
    heading.appendChild(author);
    if (reviews[i].createdAt) {
      date = document.createElement('time');
      date.className = 'community-review-date';
      date.dateTime = reviews[i].createdAt;
      date.textContent = new Date(reviews[i].createdAt).toLocaleString('zh-TW');
      heading.appendChild(date);
    }
    if (reviews[i].updatedAt) {
      edited = document.createElement('span');
      edited.className = 'community-review-edited';
      edited.textContent = '已修改';
      heading.appendChild(edited);
    }
    item.appendChild(heading);
    text = document.createElement('p');
    text.textContent = reviews[i].text;
    item.appendChild(text);
    list.appendChild(item);
  }
}

function loadCommunityReviews(restaurant) {
  var state = $('#community-reviews-state');
  state.textContent = '正在載入公開評論…';
  $('#community-reviews-list').textContent = '';
  return fetchCommunityReviews(restaurant.id).then(function (reviews) {
    if (String(activeRestaurantDetailId) === String(restaurant.id)) {
      renderCommunityReviews(reviews);
    }
  }).catch(function (error) {
    console.error('公開評論載入失敗：', error.message);
    if (String(activeRestaurantDetailId) === String(restaurant.id)) {
      state.textContent = '公開評論暫時無法載入，請稍後重試。';
    }
  });
}

function openRestaurantDetail(restaurantId) {
  var restaurant = restaurantResults.filter(function (item) {
    return String(item.id) === String(restaurantId);
  })[0];
  var stars;
  var ratingCount;
  var structuredInfo;
  var structuredItems;
  var introduction;
  var ratingElement;
  var ratingStars;
  var ratingValue;

  if (!restaurant) {
    toast('找不到這間餐廳。');
    return;
  }

  activeRestaurantDetailId = restaurant.id;
  $('#restaurant-detail-title').textContent = restaurant.name;
  $('#restaurant-detail-name').textContent = restaurant.name;

  ratingCount = Number(restaurant.ratingCount) || 0;
  ratingElement = $('#restaurant-detail-rating');
  ratingElement.textContent = '';
  if (Number.isFinite(restaurant.rating)) {
    stars = Math.max(0, Math.min(5, Math.round(restaurant.rating)));
    ratingStars = appendTextElement(
      ratingElement,
      'span',
      'restaurant-detail-rating-stars',
      '★'.repeat(stars) + '☆'.repeat(5 - stars)
    );
    ratingStars.setAttribute('aria-hidden', 'true');
    ratingValue = appendTextElement(
      ratingElement,
      'strong',
      'restaurant-detail-rating-value',
      restaurant.rating.toFixed(1)
    );
    ratingValue.setAttribute('aria-label', 'Google 評分 ' + restaurant.rating.toFixed(1));
    if (ratingCount > 0) {
      appendTextElement(
        ratingElement,
        'span',
        'restaurant-detail-rating-count',
        ratingCount.toLocaleString('zh-TW') + ' 則評論'
      );
    }
    ratingElement.setAttribute(
      'aria-label',
      'Google 評分 ' + restaurant.rating.toFixed(1) +
        (ratingCount > 0 ? '，' + ratingCount + ' 則評論' : '')
    );
    if (restaurant.dataSource === 'google') {
      setGoogleAttribution(
        'restaurant-rating-attribution',
        restaurant.googleMapsUri || restaurant.mapUrl,
        '評分來源：'
      );
      setHidden('restaurant-rating-attribution', false);
    } else {
      setHidden('restaurant-rating-attribution', true);
    }
  } else {
    ratingElement.textContent = '尚無 Google 評分資料';
    ratingElement.removeAttribute('aria-label');
    setHidden('restaurant-rating-attribution', true);
  }

  $('#restaurant-detail-meta').textContent =
    (restaurant.category ? restaurant.category + '・' : '') +
    (restaurant.address || '地圖資料未提供地址');

  structuredInfo = $('#restaurant-structured-info');
  structuredInfo.textContent = '';
  structuredItems = getStructuredInfoItems(restaurant);
  structuredItems.forEach(function (item) {
    appendTextElement(structuredInfo, 'span', 'restaurant-structured-item', item);
  });
  setHidden('restaurant-structured-info', !structuredItems.length);
  setHidden('restaurant-structured-title', !structuredItems.length);
  if (structuredItems.length && restaurant.dataSource === 'google') {
    setGoogleAttribution(
      'restaurant-structured-attribution',
      restaurant.googleMapsUri || restaurant.mapUrl,
      '店家服務與設施來源：'
    );
    setHidden('restaurant-structured-attribution', false);
  } else {
    setHidden('restaurant-structured-attribution', true);
  }

  introduction = getRestaurantIntroduction(restaurant);
  $('#restaurant-introduction').textContent = introduction.text;
  if (restaurant.dataSource === 'google') {
    setGoogleAttribution(
      'restaurant-introduction-attribution',
      restaurant.googleMapsUri || restaurant.mapUrl,
      introduction.source === 'editorial' ? '店家簡介來源：' : '店家資料來源：'
    );
    setHidden('restaurant-introduction-attribution', false);
  } else {
    setHidden('restaurant-introduction-attribution', true);
  }
  renderGoogleReviews(restaurant);
  if (restaurant.dataSource === 'google' &&
      Array.isArray(restaurant.reviews) && restaurant.reviews.length) {
    setGoogleAttribution(
      'google-reviews-attribution',
      restaurant.googleMapsUri || restaurant.mapUrl,
      '評論與作者署名來源：'
    );
  }
  setHidden(
    'google-reviews-attribution',
    restaurant.dataSource !== 'google' ||
      !Array.isArray(restaurant.reviews) ||
      restaurant.reviews.length === 0
  );

  var travel = $('#restaurant-detail-travel');
  travel.textContent = '';
  if (Number.isFinite(restaurant.distance)) {
    appendTextElement(travel, 'span', '', '🚶 步行約 ' + Math.ceil(restaurant.distance / 67) + ' 分');
    appendTextElement(travel, 'span', '', '🛵 機車約 ' + Math.ceil(restaurant.distance / 250) + ' 分');
    appendTextElement(travel, 'span', '', '🚗 開車約 ' + Math.ceil(restaurant.distance / 500) + ' 分');
  } else {
    appendTextElement(travel, 'span', '', '距離資料未提供');
  }

  $('#restaurant-detail-map').href = restaurant.mapUrl ||
    'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(restaurant.name);

  var favoriteButton = $('#restaurant-detail-favorite');
  favoriteButton.textContent = isRestaurantFavorite(restaurant)
    ? '♥ 已在口袋名單'
    : '♡ 加入口袋名單';
  var blacklistButton = $('#restaurant-detail-blacklist');
  blacklistButton.textContent = isRestaurantBlacklisted(restaurant) ? '⊘ 已加入黑名單' : '⊘ 加入黑名單';

  loadCommunityReviews(restaurant);
  go('restaurant-detail');
}

function getRestaurantForPersonalEditor(restaurantId) {
  var restaurant = restaurantResults.filter(function (item) {
    return String(item.id) === String(restaurantId);
  })[0];
  var saved = S.personal[String(restaurantId)];
  var snapshot;

  if (restaurant) return restaurant;
  if (!saved || !saved.restaurant) return null;

  snapshot = saved.restaurant;
  return {
    id: String(restaurantId),
    name: snapshot.name,
    category: snapshot.type || '',
    address: snapshot.address || '',
    mapUrl: snapshot.mapUrl || '',
    lat: null,
    lng: null,
    distance: null,
    rating: null,
    ratingCount: null,
    tags: [],
    structuredInfo: {}
  };
}

function openPersonalRecordEditor(restaurantId, returnScreen) {
  var restaurant = getRestaurantForPersonalEditor(restaurantId);
  var personal;

  if (!restaurant) {
    toast('找不到這間餐廳的私人紀錄。');
    return;
  }
  if (!restaurantResults.some(function (item) {
    return String(item.id) === String(restaurant.id);
  })) {
    restaurantResults.push(restaurant);
  }

  activeRestaurantDetailId = restaurant.id;
  personalEditorReturnScreen = returnScreen || 'my-restaurants';
  personal = getRestaurantPersonal(restaurant.id);
  $('#personal-record-title').textContent = restaurant.name;
  $('#restaurant-personal-visited').checked = personal.visited === true;
  $('#restaurant-personal-visited-date').value =
    personal.visitedAt ? String(personal.visitedAt).slice(0, 10) : '';
  $('#restaurant-personal-visited-date').disabled = personal.visited !== true;
  syncPersonalRatingChoices(personal.rating);
  $('#restaurant-personal-tags').value = Array.isArray(personal.tags)
    ? personal.tags.join(', ')
    : '';
  syncPersonalTagChoices();
  $('#personal-custom-tag').value = '';
  $('#restaurant-personal-must-order').value = '';
  $('#restaurant-personal-note').value =
    typeof personal.note === 'string' ? personal.note : '';
  go('personal-record-editor');
}

function renderRestaurantCard(restaurant) {
  var item = document.createElement('li');
  var heading = document.createElement('div');
  var name = document.createElement('h2');
  var rating;
  var ratingStars;
  var ratingValue;
  var details;
  var travelTimes;
  var structuredInfo;
  var actions;
  var favoriteButton;
  var blacklistButton;
  var mapLink;
  var ratingText;
  var ratingCount;
  var distanceText;
  var distanceInMeters;
  var distance = restaurant.distance;

  item.className = 'entry-card restaurant-card' +
    (Number.isFinite(restaurant.rating) ? '' : ' has-no-rating');
  heading.className = 'restaurant-card-heading';
  name.textContent = restaurant.name;
  name.setAttribute('data-restaurant-detail', restaurant.id);
  name.setAttribute('role', 'button');
  name.setAttribute('tabindex', '0');
  name.className = 'restaurant-card-name';
  heading.appendChild(name);

  rating = document.createElement('div');
  rating.className = Number.isFinite(restaurant.rating)
    ? 'restaurant-rating'
    : 'restaurant-rating is-unrated';
  if (Number.isFinite(restaurant.rating)) {
    ratingStars = appendTextElement(
      rating,
      'span',
      'restaurant-rating-stars',
      Array(Math.round(restaurant.rating) + 1).join('★') +
        Array(6 - Math.round(restaurant.rating)).join('☆')
    );
    ratingStars.setAttribute('aria-hidden', 'true');
    ratingValue = document.createElement('span');
    ratingCount = Number(restaurant.ratingCount) || 0;
    ratingValue.textContent = restaurant.rating.toFixed(1) +
      (ratingCount > 0
        ? ' · ' + ratingCount.toLocaleString('zh-TW') + ' 則評論'
        : '');
    rating.appendChild(ratingValue);
    ratingText = 'Google 評分 ' + restaurant.rating.toFixed(1) +
      (ratingCount > 0 ? '，' + ratingCount + ' 則評論' : '');
    rating.setAttribute('aria-label', ratingText);
  } else {
    rating.textContent = '尚無評分';
  }
  heading.appendChild(rating);

  distanceInMeters = Number.isFinite(distance) ? Math.round(distance) : null;
  distanceText = distanceInMeters === null
    ? '自訂餐廳'
    : distanceInMeters >= 1000
      ? (distanceInMeters / 1000).toFixed(1) + ' 公里'
      : distanceInMeters + ' 公尺';

  details = document.createElement('p');
  details.className = 'restaurant-meta';
  details.textContent = [restaurant.category, distanceText]
    .filter(Boolean).join('・');
  if (typeof restaurant.isOpen === 'boolean') {
    appendTextElement(
      details,
      'span',
      'restaurant-status ' + (restaurant.isOpen ? 'is-open' : 'is-closed'),
      restaurant.isOpen ? '目前營業中' : '目前休息中'
    );
  } else if (restaurant.businessStatus === 'CLOSED_TEMPORARILY') {
    appendTextElement(details, 'span', 'restaurant-status is-closed', '暫停營業');
  }

  item.appendChild(heading);
  item.appendChild(details);

  travelTimes = document.createElement('div');
  travelTimes.className = 'restaurant-travel-times';
  travelTimes.setAttribute('aria-label', '預估交通時間');
  if (Number.isFinite(distance)) {
    appendTextElement(travelTimes, 'span', 'restaurant-time restaurant-time-walk', '🚶 ' +
      Math.ceil(distance / 67) + ' 分');
    appendTextElement(travelTimes, 'span', 'restaurant-time restaurant-time-bike', '🛵 ' +
      Math.ceil(distance / 250) + ' 分');
    appendTextElement(travelTimes, 'span', 'restaurant-time restaurant-time-drive', '🚗 ' +
      Math.ceil(distance / 500) + ' 分');
  } else {
    appendTextElement(travelTimes, 'span', 'restaurant-time', '自訂餐廳');
  }
  item.appendChild(travelTimes);

  structuredInfo = document.createElement('div');
  structuredInfo.className = 'restaurant-card-structured-info';
  getStructuredInfoItems(restaurant).slice(0, 4).forEach(function (label) {
    appendTextElement(structuredInfo, 'span', '', label);
  });
  if (structuredInfo.children.length) {
    item.appendChild(structuredInfo);
  }

  actions = document.createElement('div');
  actions.className = 'restaurant-card-actions';

  mapLink = document.createElement('a');
  mapLink.className = 'entry-action restaurant-map-link';
  mapLink.href = restaurant.mapUrl;
  mapLink.target = '_blank';
  mapLink.rel = 'noopener noreferrer';
  mapLink.textContent = '導航';
  mapLink.setAttribute('aria-label', '導航至 ' + restaurant.name);

  favoriteButton = document.createElement('button');
  favoriteButton.className = 'restaurant-icon-button restaurant-favorite-button';
  favoriteButton.type = 'button';
  favoriteButton.textContent = isRestaurantFavorite(restaurant) ? '♥' : '♡';
  favoriteButton.setAttribute('data-restaurant-action', 'favorite');
  favoriteButton.setAttribute('data-restaurant-id', restaurant.id);
  favoriteButton.setAttribute('aria-pressed', String(isRestaurantFavorite(restaurant)));
  favoriteButton.setAttribute('aria-label',
    (isRestaurantFavorite(restaurant) ? '從口袋名單移除 ' : '加入口袋名單 ') +
      restaurant.name);

  blacklistButton = document.createElement('button');
  blacklistButton.className = 'restaurant-icon-button';
  blacklistButton.type = 'button';
  blacklistButton.textContent = '⊘';
  blacklistButton.setAttribute('data-restaurant-action', 'blacklist');
  blacklistButton.setAttribute('data-restaurant-id', restaurant.id);
  blacklistButton.setAttribute('aria-label', '將 ' + restaurant.name + ' 加入黑名單');

  actions.appendChild(mapLink);
  actions.appendChild(favoriteButton);
  actions.appendChild(blacklistButton);
  item.appendChild(actions);
  return item;
}

function restaurantLocationLabel() {
  if (F.auto) {
    return F.city && F.dist ? F.city + F.dist : '目前位置附近';
  }
  return [F.city, F.dist].filter(Boolean).join('');
}

function updateRadiusNotice(result) {
  var notice = $('#restaurant-radius-notice');
  var expanded = result.usedRadius > result.requestedRadius;

  notice.textContent = expanded
    ? Math.round(result.requestedRadius / 1000) + ' 公里內沒有找到，已擴大到 ' +
      (result.usedRadius >= 1000
        ? (result.usedRadius / 1000) + ' 公里'
        : result.usedRadius + ' 公尺')
    : '';
  setHidden('restaurant-radius-notice', !expanded);
}

function updateRestaurantMapCount() {
  var mapCount = visibleRestaurantResults.filter(function (restaurant) {
    return Number.isFinite(restaurant.lat) && Number.isFinite(restaurant.lng);
  }).length;

  $('#restaurant-map-count').textContent = mapCount + ' 家';
  $('#restaurant-map-open').disabled = mapCount === 0;
}

function renderRestaurantResults() {
  var list = $('#restaurant-list');
  var restaurants = restaurantResults.slice();
  var mapButton = $('#restaurant-map-open');
  var openFilter = $('#restaurant-filter-open');
  var hasOpenStatus = restaurantResults.some(function (restaurant) {
    return typeof restaurant.isOpen === 'boolean';
  });
  var i;

  if (!hasOpenStatus) {
    restaurantOpenOnly = false;
  }
  openFilter.disabled = !hasOpenStatus;
  setHidden('restaurant-filter-open', !hasOpenStatus);
  restaurants = restaurants.filter(function (restaurant) {
    return !isRestaurantBlacklisted(restaurant) &&
      (!restaurantOpenOnly || restaurant.isOpen === true);
  });
  if (restaurantFavoritesOnly) {
    restaurants = restaurants.filter(isRestaurantFavorite);
  }
  restaurants.sort(function (a, b) {
    if (lastRestaurantSearch && lastRestaurantSearch.vegOnly) {
      var vegRank = { specialty: 0, friendly: 1, unknown: 2 };
      var vegDifference = (vegRank[a.vegLevel] === undefined ? 2 : vegRank[a.vegLevel]) -
        (vegRank[b.vegLevel] === undefined ? 2 : vegRank[b.vegLevel]);
      if (vegDifference) {
        return vegDifference;
      }
    }
    if (restaurantSortMode === 'rating') {
      if (Number.isFinite(a.rating) && Number.isFinite(b.rating)) {
        return b.rating - a.rating ||
          (Number(b.ratingCount) || 0) - (Number(a.ratingCount) || 0);
      }
      if (Number.isFinite(a.rating)) {
        return -1;
      }
      if (Number.isFinite(b.rating)) {
        return 1;
      }
    }
    return (Number.isFinite(a.distance) ? a.distance : Infinity) -
      (Number.isFinite(b.distance) ? b.distance : Infinity);
  });

  visibleRestaurantResults = restaurants;
  list.textContent = '';
  for (i = 0; i < restaurants.length; i += 1) {
    list.appendChild(renderRestaurantCard(restaurants[i]));
  }

  $('#restaurant-sort-distance').classList.toggle('is-selected', restaurantSortMode === 'distance');
  $('#restaurant-sort-distance').setAttribute('aria-pressed',
    String(restaurantSortMode === 'distance'));
  $('#restaurant-sort-rating').classList.toggle('is-selected', restaurantSortMode === 'rating');
  $('#restaurant-sort-rating').setAttribute('aria-pressed',
    String(restaurantSortMode === 'rating'));
  $('#restaurant-filter-favorites').classList.toggle('is-selected', restaurantFavoritesOnly);
  $('#restaurant-filter-favorites').setAttribute('aria-pressed',
    String(restaurantFavoritesOnly));
  openFilter.classList.toggle('is-selected', restaurantOpenOnly);
  openFilter.setAttribute('aria-pressed', String(restaurantOpenOnly));
  $('#restaurant-search-summary').textContent = '找到 ' + restaurants.length +
    ' 家・' + (restaurantLocationLabel() || '附近') +
    '・範圍 ' + ((restaurantUsedRadius || F.rng) >= 1000
      ? ((restaurantUsedRadius || F.rng) / 1000) + ' 公里'
      : (restaurantUsedRadius || F.rng) + ' 公尺');
  setHidden('restaurant-filter-empty',
    !((restaurantFavoritesOnly || restaurantOpenOnly) && !restaurants.length));
  if (!restaurants.length && restaurantFavoritesOnly && restaurantOpenOnly) {
    $('#restaurant-filter-empty').textContent = '目前沒有同時符合口袋名單與營業中條件的餐廳。';
  } else if (!restaurants.length && restaurantFavoritesOnly) {
    $('#restaurant-filter-empty').textContent = '目前結果沒有口袋名單中的餐廳。';
  } else if (!restaurants.length && restaurantOpenOnly) {
    $('#restaurant-filter-empty').textContent = '目前結果沒有營業中的餐廳。';
  }
  if (restaurants.length) {
    setHidden('restaurant-veg-fallback', true);
  }
  setHidden('restaurant-empty',
    restaurantFavoritesOnly || restaurantOpenOnly || restaurants.length > 0);
  setHidden('restaurant-list', !restaurants.length);
  setHidden('restaurant-loading', true);
  setHidden('restaurant-error', true);
  setHidden('restaurant-retry', true);
  setHidden('restaurant-map-open', !restaurants.length);
  mapButton.classList.toggle('is-visible', restaurants.length > 0);
  updateRestaurantMapCount();
}

function runRestaurantSearch() {
  var category = selectedWheelCategory;
  var location = getSelectedSearchLocation();
  var vegOnly;
  var options;
  var localRestaurants;
  var alternateOptions;
  var alternateMode;

  if (restaurantSearchInProgress) {
    return;
  }
  if (!category) {
    toast('請先轉出料理類型，再搜尋附近餐廳。');
    return;
  }
  if (!location) {
    toast('請先選擇縣市和鄉鎮市區，或使用自動定位。');
    return;
  }

  vegOnly = F.meat === 'veg' || Boolean(category.vegetarianOnly);
  options = {    //冒號左邊是物件裡的欄位名稱，右邊是要放進去的值。
                 //例如 category 是欄位名稱，category.label 是它的值。
    category: category.label,  //要找哪一種料理。
    lat: location.lat,         //搜尋中心點的緯度。
    lng: location.lng,         //搜尋中心點的緯度。
    radius: F.rng,             //搜尋半徑，單位是公尺。
    vegOnly: vegOnly,          //是否只搜尋素食餐廳。
    vegMode: vegOnly ? F.vegMode : 'include' //條件判斷式。若 vegOnly 是 true，就使用使用者選的 F.vegMode；否則使用 'include'，表示不套用額外的素食模式限制。
  };
  lastRestaurantSearch = options;
  alternateVegetarianSearch = null;
  restaurantSearchInProgress = true;
  setRestaurantSearchState('loading');
  setHidden('restaurant-filter-empty', true);
  setHidden('restaurant-veg-fallback', true);
  setHidden('restaurant-map-open', true);
  setHidden('restaurant-location-note', !location.approximate);
  setHidden('restaurant-radius-notice', true);
  restaurantSortMode = 'distance';
  restaurantFavoritesOnly = false;
  restaurantOpenOnly = false;
  restaurantUsedRadius = null;
  $('#restaurants-title').textContent = '附近餐廳・' + category.label;
  go('restaurants');

  searchRestaurants(options).then(function (result) {
    localRestaurants = localRestaurantsForCategory(category.label, vegOnly);
    restaurantResults = result.restaurants.concat(localRestaurants);
    restaurantUsedRadius = result.usedRadius;
    updateRadiusNotice(result);
    renderRestaurantResults();

    if (F.meat !== 'veg' || restaurantResults.some(function (restaurant) {
      return !isRestaurantBlacklisted(restaurant);
    })) {
      return;
    }

    alternateMode = options.vegMode === 'specialty' ? 'include' : 'specialty';
    alternateOptions = Object.assign({}, options, { vegMode: alternateMode });
    searchRestaurants(alternateOptions).then(function (alternateResult) {
      var alternativeRestaurants = alternateResult.restaurants.concat(localRestaurants);
      if (!alternativeRestaurants.some(function (restaurant) {
        return !isRestaurantBlacklisted(restaurant);
      })) {
        return;
      }

      alternateVegetarianSearch = {
        options: alternateOptions,
        result: alternateResult,
        category: category.label,
        vegOnly: vegOnly
      };
      $('#restaurant-veg-fallback-message').textContent =
        options.vegMode === 'specialty'
          ? '附近找不到素食專門店；改為包含有素食選項的店後可以找到餐廳。'
          : '附近找不到有素食選項的店；只看素食專門店後可以找到餐廳。';
      setHidden('restaurant-veg-fallback', false);
    }).catch(function (error) {
      console.warn('查詢另一種素食搜尋方式失敗。', error);
    });
  }).catch(function (error) {
    var message = error.message || '餐廳搜尋失敗，請稍後重試。';
    console.error('餐廳搜尋失敗，HTTP 狀態：' + (error.status || 'network'));
    setRestaurantSearchState('error', message);
  }).then(function () {
    restaurantSearchInProgress = false;
  });
}

// 使用者可從轉盤結果直接搜尋；失敗後重試沿用同一組條件。
$('#find-restaurants').addEventListener('click', runRestaurantSearch);
$('#restaurant-retry').addEventListener('click', function () {
  if (lastRestaurantSearch && selectedWheelCategory) {
    runRestaurantSearch();
  }
});

$('#restaurant-veg-switch').addEventListener('click', function () {
  if (!alternateVegetarianSearch) {
    return;
  }

  setVegetarianModeSelection(alternateVegetarianSearch.options.vegMode);
  lastRestaurantSearch = alternateVegetarianSearch.options;
  restaurantResults = alternateVegetarianSearch.result.restaurants.concat(
    localRestaurantsForCategory(
      alternateVegetarianSearch.category,
      alternateVegetarianSearch.vegOnly
    )
  );
  restaurantUsedRadius = alternateVegetarianSearch.result.usedRadius;
  updateRadiusNotice(alternateVegetarianSearch.result);
  setHidden('restaurant-veg-fallback', true);
  alternateVegetarianSearch = null;
  renderRestaurantResults();
});

$('#restaurant-sort-distance').addEventListener('click', function () {
  restaurantSortMode = 'distance';
  renderRestaurantResults();
});

$('#restaurant-sort-rating').addEventListener('click', function () {
  restaurantSortMode = 'rating';
  renderRestaurantResults();
});

$('#restaurant-filter-favorites').addEventListener('click', function () {
  restaurantFavoritesOnly = !restaurantFavoritesOnly;
  renderRestaurantResults();
});

$('#restaurant-filter-open').addEventListener('click', function () {
  restaurantOpenOnly = !restaurantOpenOnly;
  renderRestaurantResults();
});

$('#restaurant-list').addEventListener('click', function (event) {
  var button = event.target;
  var action;
  var restaurantId;
  var restaurant;
  var entry;
  var existingIndex;

  if (event.target.hasAttribute('data-restaurant-detail')) {
    openRestaurantDetail(event.target.getAttribute('data-restaurant-detail'));
    return;
  }

  while (button && button !== this && !button.hasAttribute('data-restaurant-action')) {
    button = button.parentNode;
  }
  if (button === this || !button.hasAttribute('data-restaurant-action')) {
    return;
  }

  action = button.getAttribute('data-restaurant-action');
  restaurantId = button.getAttribute('data-restaurant-id');
  restaurant = restaurantResults.filter(function (item) {
    return String(item.id) === restaurantId;
  })[0];
  if (!restaurant) {
    console.error('找不到餐廳操作項目：' + restaurantId);
    return;
  }

  if (action === 'favorite') {
    existingIndex = S.fav.findIndex(function (favorite) {
      return favorite && typeof favorite === 'object' &&
        (favorite.id === restaurant.id || getListEntryName(favorite) === restaurant.name);
    });
    if (existingIndex >= 0 || S.fav.indexOf(restaurant.name) >= 0) {
      if (existingIndex >= 0) {
        S.fav.splice(existingIndex, 1);
      } else {
        S.fav.splice(S.fav.indexOf(restaurant.name), 1);
      }
      toast('已從口袋名單移除。');
    } else {
      entry = {
        id: restaurant.id,
        name: restaurant.name,
        type: restaurant.category,
        address: restaurant.address,
        mapUrl: restaurant.mapUrl
      };
      S.fav.push(entry);
      toast('已加入口袋名單。');
    }
    save();
    renderSavedList('fav');
  } else if (action === 'blacklist') {
    S.bl.push({
      id: restaurant.id,
      name: restaurant.name,
      type: restaurant.category,
      address: restaurant.address,
      mapUrl: restaurant.mapUrl
    });
    save();
    renderSavedList('bl');
    toast('已加入黑名單，並從目前結果移除。');
  } else {
    console.error('未知的餐廳操作：' + action);
    return;
  }

  renderRestaurantResults();
});

$('#restaurant-list').addEventListener('keydown', function (event) {
  if ((event.key === 'Enter' || event.key === ' ') &&
      event.target.hasAttribute('data-restaurant-detail')) {
    event.preventDefault();
    openRestaurantDetail(event.target.getAttribute('data-restaurant-detail'));
  }
});

$('#restaurant-comment-form').addEventListener('submit', function (event) {
  event.preventDefault();
  var restaurant = restaurantResults.filter(function (item) {
    return String(item.id) === String(activeRestaurantDetailId);
  })[0];
  var text = $('#restaurant-comment-text').value.trim();
  var rating = Number($('#restaurant-comment-rating').value);
  var submitButton = $('#restaurant-comment-form button[type="submit"]');

  if (!restaurant) {
    toast('請先選擇餐廳。');
    return;
  }
  if (!text) {
    toast('請輸入評論內容。');
    return;
  }
  if (communityReviewSubmissionInProgress) {
    return;
  }

  communityReviewSubmissionInProgress = true;
  submitButton.disabled = true;
  submitCommunityReview({
    placeId: String(restaurant.id),
    restaurantName: restaurant.name,
    rating: rating,
    text: text
  }).then(function () {
    $('#restaurant-comment-text').value = '';
    toast('評論已公開，其他使用者都能看到。');
    return loadCommunityReviews(restaurant);
  }).catch(function (error) {
    console.error('公開評論送出失敗：', error.message);
    toast(error.message || '評論送出失敗，請稍後重試。');
  }).then(function () {
    communityReviewSubmissionInProgress = false;
    submitButton.disabled = false;
  });
});

function getLocalDateInputValue() {
  var now = new Date();
  var month = String(now.getMonth() + 1).padStart(2, '0');
  var day = String(now.getDate()).padStart(2, '0');
  return now.getFullYear() + '-' + month + '-' + day;
}

function parsePersonalTags(value) {
  var uniqueTags = [];
  String(value || '').split(/[,，;；]+/).forEach(function (tag) {
    var normalizedTag = tag.trim().replace(/^#+/, '');
    if (normalizedTag && uniqueTags.indexOf(normalizedTag) === -1) {
      uniqueTags.push(normalizedTag);
    }
  });
  return uniqueTags;
}

function syncPersonalTagChoices() {
  var tags = parsePersonalTags($('#restaurant-personal-tags').value);
  document.querySelectorAll('#personal-record-editor [data-personal-tag]')
    .forEach(function (button) {
      button.setAttribute(
        'aria-pressed',
        tags.indexOf(button.getAttribute('data-personal-tag')) !== -1
      );
    });
  renderPersonalTagSelections(tags);
}

function renderPersonalTagSelections(tags) {
  var selectedTags = document.getElementById('personal-selected-tags');
  var selectedOrders = document.getElementById('personal-selected-orders');
  var tagCount = document.getElementById('personal-tag-count');

  selectedTags.textContent = '';
  selectedOrders.textContent = '';
  tags.forEach(function (value) {
    var isMustOrder = /^必點[（(].*[）)]$/.test(value);
    var tag = document.createElement('button');
    tag.type = 'button';
    tag.className = 'personal-selected-tag' +
      (isMustOrder ? ' personal-selected-order' : '');
    tag.setAttribute('data-remove-personal-tag', value);
    tag.setAttribute('aria-label', '移除標籤 ' + value);
    tag.textContent = (isMustOrder ? '' : '#') +
      value.replace(/^必點[（(]/, '').replace(/[）)]$/, '') + ' ×';
    (isMustOrder ? selectedOrders : selectedTags).appendChild(tag);
  });
  tagCount.textContent = '已選 ' + tags.length + ' / 20';
}

function syncPersonalRatingChoices(rating) {
  activePersonalRating = Number.isInteger(Number(rating))
    ? Math.max(0, Math.min(5, Number(rating)))
    : 0;
  document.querySelectorAll('#restaurant-personal-rating [data-personal-rating]')
    .forEach(function (button) {
      var value = Number(button.getAttribute('data-personal-rating'));
      button.classList.toggle('is-selected', value <= activePersonalRating);
      button.setAttribute('aria-pressed', String(value === activePersonalRating));
    });
}

function updatePersonalTags(tags) {
  var uniqueTags = [];
  tags.forEach(function (tag) {
    var normalizedTag = String(tag || '').trim().replace(/^#+/, '');
    if (normalizedTag && uniqueTags.indexOf(normalizedTag) === -1) {
      uniqueTags.push(normalizedTag);
    }
  });
  $('#restaurant-personal-tags').value = uniqueTags.join(', ');
  syncPersonalTagChoices();
}

$('#restaurant-personal-tags').addEventListener('input', syncPersonalTagChoices);

$('#restaurant-personal-rating').addEventListener('click', function (event) {
  var button = event.target.closest('[data-personal-rating]');
  var rating;
  if (!button) return;
  rating = Number(button.getAttribute('data-personal-rating'));
  syncPersonalRatingChoices(activePersonalRating === rating ? 0 : rating);
});

$('#restaurant-personal-form').addEventListener('click', function (event) {
  var removeButton = event.target.closest('[data-remove-personal-tag]');
  var tagButton = event.target.closest('[data-personal-tag]');
  var tags;
  var value;
  var selectedTag;
  var dateButton = event.target.closest('[data-visit-date]');
  var date;

  if (removeButton) {
    value = removeButton.getAttribute('data-remove-personal-tag');
    tags = parsePersonalTags($('#restaurant-personal-tags').value)
      .filter(function (tag) { return tag !== value; });
    updatePersonalTags(tags);
    return;
  }

  if (tagButton) {
    tags = parsePersonalTags($('#restaurant-personal-tags').value);
    selectedTag = tagButton.getAttribute('data-personal-tag');
    if (tags.indexOf(selectedTag) === -1) {
      if (tags.length >= 20) {
        toast('私人標籤最多可輸入 20 個。');
        return;
      }
      tags.push(selectedTag);
    } else {
      tags = tags.filter(function (tag) { return tag !== selectedTag; });
    }
    updatePersonalTags(tags);
    return;
  }

  if (!dateButton) return;
  date = new Date();
  date.setHours(12, 0, 0, 0);
  if (dateButton.getAttribute('data-visit-date') === 'yesterday') {
    date.setDate(date.getDate() - 1);
  }
  $('#restaurant-personal-visited').checked = true;
  $('#restaurant-personal-visited-date').disabled = false;
  $('#restaurant-personal-visited-date').value = [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0')
  ].join('-');
});

$('#restaurant-personal-form').addEventListener('change', function (event) {
  if (event.target.id === 'restaurant-personal-visited') {
    $('#restaurant-personal-visited-date').disabled = !event.target.checked;
  }
});

$('#personal-custom-tag-add').addEventListener('click', function () {
  var input = $('#personal-custom-tag');
  var tag = input.value.trim().replace(/^#+/, '');
  var tags = parsePersonalTags($('#restaurant-personal-tags').value);

  if (!tag) {
    toast('請先輸入標籤名稱。');
    input.focus();
    return;
  }
  if (/[,，;；]/.test(tag)) {
    toast('一次只能加入一個標籤。');
    input.focus();
    return;
  }
  if (tags.indexOf(tag) === -1 && tags.length >= 20) {
    toast('私人標籤最多可輸入 20 個。');
    return;
  }
  if (tags.indexOf(tag) === -1) tags.push(tag);
  updatePersonalTags(tags);
  input.value = '';
});

$('#personal-custom-tag').addEventListener('keydown', function (event) {
  if (event.key === 'Enter') {
    event.preventDefault();
    $('#personal-custom-tag-add').click();
  }
});

$('#restaurant-personal-must-order-add').addEventListener('click', function () {
  var dishName = $('#restaurant-personal-must-order').value.trim();
  var tag;
  var tags;
  if (!dishName) {
    toast('請先輸入必點餐點名稱。');
    $('#restaurant-personal-must-order').focus();
    return;
  }
  if (/[,，;；]/.test(dishName)) {
    toast('餐點名稱請輸入單一品項，不要使用逗號或分號。');
    $('#restaurant-personal-must-order').focus();
    return;
  }

  tag = '必點(' + dishName + ')';
  tags = parsePersonalTags($('#restaurant-personal-tags').value);
  if (tags.indexOf(tag) === -1 && tags.length >= 20) {
    toast('私人標籤最多可輸入 20 個。');
    return;
  }
  if (tags.indexOf(tag) === -1) tags.push(tag);
  updatePersonalTags(tags);
  $('#restaurant-personal-must-order').value = '';
});

$('#restaurant-personal-must-order').addEventListener('keydown', function (event) {
  if (event.key === 'Enter') {
    event.preventDefault();
    $('#restaurant-personal-must-order-add').click();
  }
});

$('#restaurant-personal-visited').addEventListener('change', function () {
  var dateInput = $('#restaurant-personal-visited-date');
  dateInput.disabled = !this.checked;
  if (this.checked && !dateInput.value) {
    dateInput.value = getLocalDateInputValue();
  }
});

$('#restaurant-personal-edit').addEventListener('click', function () {
  openPersonalRecordEditor(activeRestaurantDetailId, 'restaurant-detail');
});

$('#personal-record-back').addEventListener('click', function () {
  go(personalEditorReturnScreen);
});

$('#restaurant-personal-form').addEventListener('submit', function (event) {
  event.preventDefault();
  var restaurant = getRestaurantForPersonalEditor(activeRestaurantDetailId);
  var visited = $('#restaurant-personal-visited').checked;
  var visitedDate = $('#restaurant-personal-visited-date').value;
  var uniqueTags = parsePersonalTags($('#restaurant-personal-tags').value);
  var note = $('#restaurant-personal-note').value.trim();
  var personal;

  if (!restaurant) {
    toast('請先選擇餐廳。');
    return;
  }
  if (uniqueTags.length > 20) {
    toast('私人標籤最多可輸入 20 個。');
    return;
  }
  if (visited && !visitedDate) {
    visitedDate = getLocalDateInputValue();
  }

  personal = {
    visited: visited,
    visitedAt: visited ? visitedDate : '',
    rating: activePersonalRating,
    tags: uniqueTags,
    note: note,
    restaurant: getPersonalRestaurantSnapshot(restaurant)
  };
  if (!personal.visited && !personal.rating && !personal.tags.length && !personal.note) {
    delete S.personal[String(restaurant.id)];
  } else {
    S.personal[String(restaurant.id)] = personal;
  }
  if (!save()) return;
  renderPersonalRestaurants();
  go(personalEditorReturnScreen);
  toast('私人紀錄已儲存。');
});

$('#restaurant-detail-favorite').addEventListener('click', function () {
  var restaurant = restaurantResults.filter(function (item) {
    return String(item.id) === String(activeRestaurantDetailId);
  })[0];
  if (!restaurant) return;

  if (isRestaurantFavorite(restaurant)) {
    var favoriteIndex = S.fav.findIndex(function (entry) {
      return entry && typeof entry === 'object' &&
        (entry.id === restaurant.id || getListEntryName(entry) === restaurant.name);
    });
    if (favoriteIndex >= 0) S.fav.splice(favoriteIndex, 1);
    else S.fav.splice(S.fav.indexOf(restaurant.name), 1);
    toast('已從口袋名單移除。');
  } else {
    S.fav.push({
      id: restaurant.id,
      name: restaurant.name,
      type: restaurant.category,
      address: restaurant.address,
      mapUrl: restaurant.mapUrl
    });
    toast('已加入口袋名單。');
  }
  save();
  renderSavedList('fav');
  openRestaurantDetail(restaurant.id);
});

$('#restaurant-detail-blacklist').addEventListener('click', function () {
  var restaurant = restaurantResults.filter(function (item) {
    return String(item.id) === String(activeRestaurantDetailId);
  })[0];
  if (!restaurant) return;

  S.bl.push({
    id: restaurant.id,
    name: restaurant.name,
    type: restaurant.category,
    address: restaurant.address,
    mapUrl: restaurant.mapUrl
  });
  save();
  renderSavedList('bl');
  toast('已加入黑名單。');
  openRestaurantDetail(restaurant.id);
});

function closeRestaurantMap() {
  setHidden('restaurant-map-dialog', true);
  $('#restaurant-map-open').focus();
}

function openRestaurantMap() {
  var entries = visibleRestaurantResults.filter(function (restaurant) {
    return Number.isFinite(restaurant.lat) && Number.isFinite(restaurant.lng);
  });
  var bounds;
  var marker;
  var popup;
  var title;
  var link;
  var i;

  if (!entries.length) {
    toast('目前沒有可顯示在地圖上的餐廳位置。');
    return;
  }
  if (typeof window.L === 'undefined') {
    console.error('Leaflet 地圖程式載入失敗。');
    toast('地圖無法載入，請檢查網路連線後重試。');
    return;
  }

  setHidden('restaurant-map-dialog', false);
  $('#restaurant-map-close').focus();
  if (!restaurantMap) {
    restaurantMap = window.L.map('restaurant-map-canvas', {
      scrollWheelZoom: false
    });
    restaurantMapTiles = window.L.tileLayer(
      'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'
      }
    ).addTo(restaurantMap);
    restaurantMapTiles.once('tileerror', function () {
      console.error('附近餐廳地圖圖磚載入失敗。');
      toast('地圖圖磚載入失敗，請檢查網路連線。');
    });
  }

  restaurantMap.eachLayer(function (layer) {
    if (layer instanceof window.L.Marker) {
      restaurantMap.removeLayer(layer);
    }
  });
  bounds = [];
  for (i = 0; i < entries.length; i += 1) {
    marker = window.L.marker([entries[i].lat, entries[i].lng]).addTo(restaurantMap);
    popup = document.createElement('div');
    title = document.createElement('strong');
    title.textContent = entries[i].name;
    popup.appendChild(title);
    link = document.createElement('a');
    link.href = entries[i].mapUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = '開啟導航';
    popup.appendChild(link);
    marker.bindPopup(popup);
    bounds.push([entries[i].lat, entries[i].lng]);
  }

  window.setTimeout(function () {
    restaurantMap.invalidateSize();
    if (bounds.length === 1) {
      restaurantMap.setView(bounds[0], 16);
    } else {
      restaurantMap.fitBounds(bounds, { padding: [24, 24], maxZoom: 16 });
    }
  }, 0);
}

$('#restaurant-map-open').addEventListener('click', openRestaurantMap);
$('#restaurant-map-close').addEventListener('click', closeRestaurantMap);
$('#restaurant-map-dialog').addEventListener('click', function (event) {
  if (event.target === this) {
    closeRestaurantMap();
  }
});
document.addEventListener('keydown', function (event) {
  if (event.key === 'Escape' &&
    !$('#restaurant-map-dialog').classList.contains('hidden')) {
    closeRestaurantMap();
  }
});

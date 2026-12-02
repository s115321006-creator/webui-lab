/* 這個檔案負責口袋名單與黑名單清單的顯示、移除和儲存。 */
function getListEntryName(entry) {
  if (typeof entry === 'string') {
    return entry;
  }

  if (entry && typeof entry === 'object') {
    return entry.name || entry.title || entry.restaurant || '未命名餐廳';
  }

  return '未命名餐廳';
}

function renderSavedList(listName) {
  var isFavorite = listName === 'fav';
  var entries = isFavorite ? S.fav : S.bl;
  var elementId = isFavorite ? 'favorites-list' : 'blacklist-list';
  var emptyId = isFavorite ? 'favorites-empty' : 'blacklist-empty';
  var list = document.getElementById(elementId);
  var i;
  var item;
  var copy;
  var title;
  var details;
  var removeButton;
  var entry;
  var description;

  list.textContent = '';

  for (i = 0; i < entries.length; i += 1) {
    entry = entries[i];
    item = document.createElement('li');
    item.className = 'entry-card';

    copy = document.createElement('div');
    copy.className = 'entry-copy';
    title = document.createElement('strong');
    title.textContent = getListEntryName(entry);
    copy.appendChild(title);

    description = entry && typeof entry === 'object'
      ? [entry.type, entry.address].filter(Boolean).join('・')
      : '';
    if (description) {
      details = document.createElement('p');
      details.textContent = description;
      copy.appendChild(details);
    }

    removeButton = document.createElement('button');
    removeButton.className = 'entry-action';
    removeButton.type = 'button';
    removeButton.textContent = '移除';
    removeButton.setAttribute('data-list-remove', listName);
    removeButton.setAttribute('data-index', String(i));
    removeButton.setAttribute('aria-label', '從清單移除 ' + getListEntryName(entry));

    item.appendChild(copy);
    item.appendChild(removeButton);
    list.appendChild(item);
  }

  setHidden(emptyId, entries.length > 0);
  updateHomeListCounts();
}

function getSavedPersonalRestaurants() {
  return Object.keys(S.personal).map(function (id) {
    return { id: id, personal: S.personal[id] };
  }).filter(function (entry) {
    var personal = entry.personal;
    return personal && typeof personal === 'object' &&
      personal.restaurant && typeof personal.restaurant.name === 'string' &&
      personal.restaurant.name &&
      (personal.visited || (Array.isArray(personal.tags) && personal.tags.length) ||
        personal.note);
  });
}

function renderPersonalRestaurants() {
  var entries = getSavedPersonalRestaurants();
  var list = document.getElementById('personal-restaurants-list');
  var i;
  var entry;
  var personal;
  var restaurant;
  var item;
  var copy;
  var title;
  var details;
  var note;
  var mapLink;
  var summary;
  var actions;
  var editButton;

  list.textContent = '';
  for (i = 0; i < entries.length; i += 1) {
    entry = entries[i];
    personal = entry.personal;
    restaurant = personal.restaurant;
    item = document.createElement('li');
    item.className = 'entry-card personal-restaurant-entry';
    copy = document.createElement('div');
    copy.className = 'entry-copy';
    title = document.createElement('strong');
    title.textContent = restaurant.name;
    copy.appendChild(title);

    details = document.createElement('p');
    details.textContent = [restaurant.type, restaurant.address].filter(Boolean).join('・');
    if (details.textContent) copy.appendChild(details);

    if (personal.visited) {
      note = document.createElement('p');
      note.textContent = '我去過' +
        (personal.visitedAt ? '・' + personal.visitedAt : '');
      copy.appendChild(note);
    }
    if (Array.isArray(personal.tags) && personal.tags.length) {
      note = document.createElement('p');
      note.textContent = personal.tags.map(function (tag) {
        return '#' + String(tag).replace(/^#/, '');
      }).join(' ');
      note.className = 'personal-restaurant-tags';
      copy.appendChild(note);
    }
    if (typeof personal.note === 'string' && personal.note) {
      note = document.createElement('p');
      note.className = 'personal-restaurant-note';
      note.textContent = personal.note;
      copy.appendChild(note);
    }
    item.appendChild(copy);
    actions = document.createElement('div');
    actions.className = 'personal-restaurant-actions';
    if (restaurant.mapUrl) {
      mapLink = document.createElement('a');
      mapLink.className = 'entry-action personal-navigation-button';
      mapLink.href = restaurant.mapUrl;
      mapLink.target = '_blank';
      mapLink.rel = 'noopener noreferrer';
      mapLink.textContent = '導航';
      mapLink.setAttribute('aria-label', '在地圖開啟 ' + restaurant.name);
      actions.appendChild(mapLink);
    }
    editButton = document.createElement('button');
    editButton.className = 'entry-action personal-edit-button';
    editButton.type = 'button';
    editButton.textContent = '編輯';
    editButton.setAttribute('data-personal-edit', entry.id);
    editButton.setAttribute('aria-label', '編輯 ' + restaurant.name);
    actions.appendChild(editButton);
    item.appendChild(actions);
    list.appendChild(item);
  }

  setHidden('personal-restaurants-empty', entries.length > 0);
  summary = $('#personal-restaurants-summary');
  if (summary) {
    var visitedCount = entries.filter(function (entry) {
      return entry.personal.visited === true;
    }).length;
    var wishCount = entries.filter(function (entry) {
      return Array.isArray(entry.personal.tags) &&
        entry.personal.tags.indexOf('下次再訪') !== -1;
    }).length;
    summary.textContent =
      '共 ' + entries.length + ' 家店｜已去過 ' + visitedCount +
      ' 家｜想再訪 ' + wishCount + ' 家';
  }
  updateHomeListCounts();
}

function updateHomeListCounts() {
  var personalCount = getSavedPersonalRestaurants().length;
  $('#favorites-count').textContent = S.fav.length ? '(' + S.fav.length + ')' : '';
  $('#blacklist-count').textContent = S.bl.length ? '(' + S.bl.length + ')' : '';
  $('#personal-restaurants-count').textContent = personalCount ? '(' + personalCount + ')' : '';
}

function renderMyCommunityReviews(reviews) {
  var list = $('#my-community-reviews-list');
  var state = $('#my-community-reviews-state');
  var count = $('#my-reviews-count');
  var i;
  var review;
  var item;
  var heading;
  var title;
  var rating;
  var timestamp;
  var edited;
  var text;
  var actions;
  var editButton;
  var deleteButton;
  var form;
  var label;
  var select;
  var option;
  var textarea;
  var formActions;
  var saveButton;
  var cancelButton;
  var value;

  list.textContent = '';
  count.textContent = reviews.length ? '(' + reviews.length + ')' : '';
  state.textContent = reviews.length ? '' : '目前沒有由此瀏覽器發布的評論。';

  for (i = 0; i < reviews.length; i += 1) {
    review = reviews[i];
    item = document.createElement('li');
    item.className = 'my-review-card';
    item.setAttribute('data-community-review-id', String(review.id));
    item.setAttribute('data-community-review-place-id', review.placeId);

    heading = document.createElement('div');
    heading.className = 'my-review-heading';
    title = document.createElement('strong');
    title.textContent = review.restaurantName;
    heading.appendChild(title);
    rating = document.createElement('span');
    rating.className = 'my-review-rating';
    rating.textContent = '★'.repeat(review.rating) + '☆'.repeat(5 - review.rating);
    rating.setAttribute('aria-label', review.rating + ' 顆星');
    heading.appendChild(rating);
    timestamp = document.createElement('time');
    timestamp.className = 'my-review-time';
    timestamp.dateTime = review.updatedAt || review.createdAt;
    timestamp.textContent = new Date(timestamp.dateTime).toLocaleString('zh-TW');
    heading.appendChild(timestamp);
    if (review.updatedAt) {
      edited = document.createElement('span');
      edited.className = 'my-review-edited';
      edited.textContent = '已編輯';
      heading.appendChild(edited);
    }
    item.appendChild(heading);

    text = document.createElement('p');
    text.className = 'my-review-text';
    text.textContent = review.text;
    item.appendChild(text);

    actions = document.createElement('div');
    actions.className = 'my-review-actions';
    editButton = document.createElement('button');
    editButton.className = 'button button-outline';
    editButton.type = 'button';
    editButton.textContent = '編輯';
    editButton.setAttribute('data-community-review-edit', String(review.id));
    actions.appendChild(editButton);
    deleteButton = document.createElement('button');
    deleteButton.className = 'button button-outline my-review-delete';
    deleteButton.type = 'button';
    deleteButton.textContent = '刪除';
    deleteButton.setAttribute('data-community-review-delete', String(review.id));
    actions.appendChild(deleteButton);
    item.appendChild(actions);

    form = document.createElement('form');
    form.className = 'my-review-edit-form hidden';
    form.setAttribute('data-community-review-form', String(review.id));
    label = document.createElement('label');
    label.textContent = '評分';
    select = document.createElement('select');
    select.name = 'rating';
    select.setAttribute('aria-label', '評論評分');
    for (value = 5; value >= 1; value -= 1) {
      option = document.createElement('option');
      option.value = String(value);
      option.textContent = value + ' 顆星';
      if (value === review.rating) option.selected = true;
      select.appendChild(option);
    }
    label.appendChild(select);
    form.appendChild(label);
    label = document.createElement('label');
    label.textContent = '評論內容';
    textarea = document.createElement('textarea');
    textarea.name = 'text';
    textarea.maxLength = 300;
    textarea.rows = 3;
    textarea.required = true;
    textarea.value = review.text;
    label.appendChild(textarea);
    form.appendChild(label);
    formActions = document.createElement('div');
    formActions.className = 'my-review-actions';
    saveButton = document.createElement('button');
    saveButton.className = 'button button-primary';
    saveButton.type = 'submit';
    saveButton.textContent = '儲存修改';
    formActions.appendChild(saveButton);
    cancelButton = document.createElement('button');
    cancelButton.className = 'button button-outline';
    cancelButton.type = 'button';
    cancelButton.textContent = '取消';
    cancelButton.setAttribute('data-community-review-cancel', String(review.id));
    formActions.appendChild(cancelButton);
    form.appendChild(formActions);
    item.appendChild(form);
    list.appendChild(item);
  }
}

function loadMyCommunityReviews() {
  var state = $('#my-community-reviews-state');
  state.textContent = '正在載入我的評論…';
  return fetchMyCommunityReviews().then(function (reviews) {
    renderMyCommunityReviews(reviews);
    return reviews;
  }).catch(function (error) {
    console.error('我的評論載入失敗：', error.message);
    state.textContent = error.message || '我的評論載入失敗，請稍後重試。';
    $('#my-community-reviews-list').textContent = '';
    throw error;
  });
}

function refreshRestaurantCommunityReviews(placeId) {
  if (String(activeRestaurantDetailId) !== String(placeId)) return;
  fetchCommunityReviews(placeId).then(function (reviews) {
    if (String(activeRestaurantDetailId) === String(placeId)) {
      renderCommunityReviews(reviews);
    }
  }).catch(function (error) {
    console.error('公開評論同步失敗：', error.message);
  });
}

var communityReviewManageInProgress = false;

$('#my-community-reviews-list').addEventListener('click', function (event) {
  var editButton = event.target.closest('[data-community-review-edit]');
  var cancelButton = event.target.closest('[data-community-review-cancel]');
  var deleteButton = event.target.closest('[data-community-review-delete]');
  var reviewId;
  var item;
  var form;

  if (editButton) {
    item = editButton.closest('[data-community-review-id]');
    form = item.querySelector('[data-community-review-form]');
    form.classList.remove('hidden');
    editButton.disabled = true;
    return;
  }
  if (cancelButton) {
    item = cancelButton.closest('[data-community-review-id]');
    item.querySelector('[data-community-review-form]').classList.add('hidden');
    item.querySelector('[data-community-review-edit]').disabled = false;
    return;
  }
  if (!deleteButton || communityReviewManageInProgress) return;
  reviewId = deleteButton.getAttribute('data-community-review-delete');
  if (!window.confirm('確定刪除這則公開評論嗎？其他使用者也會看不到。')) return;

  communityReviewManageInProgress = true;
  deleteButton.disabled = true;
  deleteCommunityReview(reviewId).then(function () {
    toast('評論已刪除，其他使用者也不會再看到。');
    refreshRestaurantCommunityReviews(
      deleteButton.closest('[data-community-review-id]')
        .getAttribute('data-community-review-place-id')
    );
    return loadMyCommunityReviews().catch(function (error) {
      console.error('評論已刪除，但我的評論清單重新載入失敗：', error.message);
    });
  }).catch(function (error) {
    console.error('評論刪除失敗：', error.message);
    toast(error.message || '評論刪除失敗，請稍後重試。');
  }).then(function () {
    communityReviewManageInProgress = false;
  });
});

$('#my-community-reviews-list').addEventListener('submit', function (event) {
  var form = event.target.closest('[data-community-review-form]');
  var item;
  var reviewId;
  var payload;
  var submitButton;

  if (!form) return;
  event.preventDefault();
  if (communityReviewManageInProgress) return;

  item = form.closest('[data-community-review-id]');
  reviewId = form.getAttribute('data-community-review-form');
  payload = {
    rating: Number(form.elements.rating.value),
    text: form.elements.text.value.trim()
  };
  if (!payload.text) {
    toast('請輸入評論內容。');
    return;
  }

  communityReviewManageInProgress = true;
  submitButton = form.querySelector('button[type="submit"]');
  submitButton.disabled = true;
  updateCommunityReview(reviewId, payload).then(function () {
    toast('評論已修改，其他使用者會看到更新內容。');
    refreshRestaurantCommunityReviews(
      item.getAttribute('data-community-review-place-id')
    );
    return loadMyCommunityReviews().catch(function (error) {
      console.error('評論已修改，但我的評論清單重新載入失敗：', error.message);
    });
  }).catch(function (error) {
    console.error('評論修改失敗：', error.message);
    toast(error.message || '評論修改失敗，請稍後重試。');
    submitButton.disabled = false;
  }).then(function () {
    communityReviewManageInProgress = false;
  });
});

document.addEventListener('click', function (event) {
  var button = event.target;
  var listName;
  var index;
  var entries;

  if (!button.hasAttribute('data-list-remove')) {
    return;
  }

  listName = button.getAttribute('data-list-remove');
  index = Number(button.getAttribute('data-index'));
  entries = listName === 'fav' ? S.fav : S.bl;

  if (index < 0 || index >= entries.length || Math.floor(index) !== index) {
    console.error('清單項目索引無效。');
    return;
  }

  entries.splice(index, 1);
  save();
  renderSavedList(listName);
  toast(listName === 'fav' ? '已從口袋名單移除。' : '已從黑名單移除。');
});

document.addEventListener('click', function (event) {
  var target = event.target;

  while (target && target !== document) {
    if (target.getAttribute('data-go') === 'favorites') {
      renderSavedList('fav');
      return;
    }
    if (target.getAttribute('data-go') === 'blacklist') {
      renderSavedList('bl');
      return;
    }
    if (target.getAttribute('data-go') === 'my-restaurants') {
      renderPersonalRestaurants();
      return;
    }
    if (target.getAttribute('data-go') === 'my-reviews') {
      loadMyCommunityReviews().catch(function () {});
      return;
    }
    target = target.parentNode;
  }
});

document.addEventListener('click', function (event) {
  var button = event.target.closest('[data-personal-edit]');
  var id;
  var personal;
  var restaurant;

  if (!button) return;
  id = button.getAttribute('data-personal-edit');
  personal = S.personal[String(id)];
  if (!personal || !personal.restaurant) return;

  restaurant = {
    id: String(id),
    name: personal.restaurant.name,
    category: personal.restaurant.type || '',
    address: personal.restaurant.address || '',
    mapUrl: personal.restaurant.mapUrl || '',
    lat: null,
    lng: null,
    distance: null,
    rating: null,
    ratingCount: null,
    tags: [],
    structuredInfo: {}
  };
  if (!restaurantResults.some(function (item) {
    return String(item.id) === String(restaurant.id);
  })) {
    restaurantResults.push(restaurant);
  }
  activeRestaurantDetailId = restaurant.id;
  openRestaurantDetail(restaurant.id);
  var backButton = $('#restaurant-detail .back-button');
  if (backButton) {
    backButton.setAttribute('data-go', 'my-restaurants');
  }
});

renderSavedList('fav');
renderSavedList('bl');
renderPersonalRestaurants();

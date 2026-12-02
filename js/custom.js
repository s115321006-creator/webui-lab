/* 管理自製轉盤、自訂餐廳與 Google 搜尋結果。 */
var CUSTOM_WHEEL_TEMPLATES = {
  taiwan: {
    name: '台灣小吃',
    options: [
      ['滷肉飯', '🍚'], ['牛肉麵', '🍜'], ['雞排', '🍗'],
      ['蚵仔煎', '🦪'], ['鹽酥雞', '🍢'], ['滷味', '🥢']
    ]
  },
  student: {
    name: '學生午餐',
    options: [
      ['自助餐', '🍱'], ['水餃', '🥟'], ['便當', '🍱'],
      ['鍋燒麵', '🍜'], ['咖哩飯', '🍛'], ['超商', '🏪']
    ]
  },
  night: {
    name: '宵夜',
    options: [
      ['鹽酥雞', '🍗'], ['滷味', '🥢'], ['泡麵', '🍜'],
      ['豆漿店', '🥛'], ['燒烤', '🍢'], ['水餃', '🥟']
    ]
  }
};
var GOOGLE_PLACE_RESULTS = [];

S.customWheels = (Array.isArray(S.customWheels) ? S.customWheels : [])
  .map(function (savedWheel) {
    var wheel = Object.assign({}, savedWheel);
    wheel.options = (Array.isArray(wheel.options) ? wheel.options : [])
      .filter(function (option) {
        return option && typeof option.label === 'string';
      })
      .map(function (option) {
        return {
          id: option.id || createCustomId(),
          label: option.label,
          emoji: option.emoji || '',
          restaurantId: option.restaurantId || ''
        };
      });
    wheel.showEmoji = wheel.showEmoji !== false;
    return wheel;
  });
S.custR = (Array.isArray(S.custR) ? S.custR : []).map(function (savedRestaurant) {
  var restaurant = Object.assign({}, savedRestaurant);
  restaurant.types = Array.isArray(restaurant.types)
    ? restaurant.types
    : Array.isArray(restaurant.type)
      ? restaurant.type
      : restaurant.type
        ? [restaurant.type]
        : [];
  restaurant.types = restaurant.types.filter(function (type) {
    return typeof type === 'string' && type.trim();
  });
  restaurant.type = restaurant.types[0] || '';
  if (!restaurant.vegetarianLevel) {
    restaurant.vegetarianLevel = restaurant.vegetarian ? 'options' : 'unknown';
  }
  restaurant.tags = Array.isArray(restaurant.tags) ? restaurant.tags : [];
  return restaurant;
});

function createCustomId() {
  return String(Date.now()) + '-' + Math.floor(Math.random() * 1000000);
}

function localDateString(date) {
  var current = date || new Date();
  return current.getFullYear() + '-' +
    String(current.getMonth() + 1).padStart(2, '0') + '-' +
    String(current.getDate()).padStart(2, '0');
}

function wasRecentlyEaten(dateString) {
  var eatenTime;
  var todayTime;
  var daysAgo;

  if (!dateString) {
    return false;
  }
  eatenTime = Date.parse(dateString + 'T00:00:00');
  todayTime = Date.parse(localDateString() + 'T00:00:00');
  daysAgo = Math.floor((todayTime - eatenTime) / 86400000);
  return daysAgo >= 0 && daysAgo <= 1;
}

function getSelectedCustomWheel() {
  var selectedId = S.selectedCustomWheelId || $('#custom-wheel-select').value;
  var i;

  for (i = 0; i < S.customWheels.length; i += 1) {
    if (S.customWheels[i].id === selectedId) {
      return S.customWheels[i];
    }
  }
  return null;
}

function renderCustomWheel() {
  var select = $('#custom-wheel-select');
  var list = $('#custom-wheel-options');
  var wheel = getSelectedCustomWheel();
  var i;
  var selectOption;
  var option;
  var item;
  var copy;
  var title;
  var removeButton;

  select.textContent = '';
  if (!S.customWheels.length) {
    selectOption = document.createElement('option');
    selectOption.value = '';
    selectOption.textContent = '尚未建立轉盤';
    select.appendChild(selectOption);
    select.disabled = true;
    setHidden('custom-wheel-list-empty', false);
    setHidden('custom-wheel-editor', true);
    return;
  }

  select.disabled = false;
  setHidden('custom-wheel-list-empty', true);
  for (i = 0; i < S.customWheels.length; i += 1) {
    selectOption = document.createElement('option');
    selectOption.value = S.customWheels[i].id;
    selectOption.textContent = S.customWheels[i].name;
    select.appendChild(selectOption);
  }
  if (!wheel) {
    wheel = S.customWheels[0];
  }
  select.value = wheel.id;
  S.selectedCustomWheelId = wheel.id;
  $('#custom-wheel-emojis').checked = wheel.showEmoji;
  setHidden('custom-wheel-editor', false);
  list.textContent = '';

  for (i = 0; i < wheel.options.length; i += 1) {
    option = wheel.options[i];
    item = document.createElement('li');
    item.className = 'entry-card custom-wheel-option';
    copy = document.createElement('div');
    copy.className = 'entry-copy';
    title = document.createElement('strong');
    title.textContent = (option.emoji ? option.emoji + ' ' : '') + option.label;
    copy.appendChild(title);
    removeButton = document.createElement('button');
    removeButton.className = 'entry-action';
    removeButton.type = 'button';
    removeButton.textContent = '刪除';
    removeButton.setAttribute('data-wheel-option-remove', String(i));
    removeButton.setAttribute('aria-label', '刪除選項 ' + option.label);
    item.appendChild(copy);
    item.appendChild(removeButton);
    list.appendChild(item);
  }
  setHidden('custom-wheel-empty', wheel.options.length > 0);
}

function addCustomWheel(name, template) {
  var wheel = {
    id: createCustomId(),
    name: name,
    showEmoji: true,
    options: []
  };
  var i;

  if (template) {
    for (i = 0; i < template.options.length; i += 1) {
      wheel.options.push({
        id: createCustomId(),
        label: template.options[i][0],
        emoji: template.options[i][1]
      });
    }
  }

  S.customWheels.push(wheel);
  S.selectedCustomWheelId = wheel.id;
  if (!save()) {
    S.customWheels.pop();
    renderCustomWheel();
    return;
  }
  renderCustomWheel();
  toast('已建立轉盤：' + name);
}

function renderRestaurantTypes(categories) {
  var container = $('#restaurant-type-options');
  var option;
  var label;
  var i;

  container.textContent = '';
  for (i = 0; i < categories.length; i += 1) {
    label = document.createElement('label');
    label.className = 'checkbox-label restaurant-type-option';
    option = document.createElement('input');
    option.type = 'checkbox';
    option.name = 'types';
    option.value = categories[i].name;
    option.id = 'restaurant-type-' + i;
    label.appendChild(option);
    label.appendChild(document.createTextNode(
      categories[i].name === '其他' ? '其他（轉盤類型）' : categories[i].name
    ));
    container.appendChild(label);
  }

  label = document.createElement('label');
  label.className = 'checkbox-label restaurant-type-option';
  option = document.createElement('input');
  option.type = 'checkbox';
  option.name = 'types';
  option.value = '__other__';
  option.id = 'restaurant-type-other';
  label.appendChild(option);
  label.appendChild(document.createTextNode('其他（自行輸入）'));
  container.appendChild(label);
  $('#restaurant-submit').disabled = false;
}

function getRestaurantTypes() {
  var selectedInputs = Array.prototype.slice.call(
    document.querySelectorAll('#restaurant-type-options input[name="types"]:checked')
  );
  var hasOther = selectedInputs.some(function (input) {
    return input.value === '__other__';
  });
  var customType = $('#other-restaurant-type').value.trim();
  var selectedTypes;

  if (hasOther && !customType) {
    return [];
  }
  selectedTypes = selectedInputs.map(function (input) {
    return input.value === '__other__' ? customType : input.value;
  }).filter(Boolean);

  return selectedTypes.filter(function (type, index) {
    return selectedTypes.indexOf(type) === index;
  });
}

function getVegetarianLevel(restaurant) {
  if (restaurant.vegetarianLevel) {
    return restaurant.vegetarianLevel;
  }
  if (restaurant.vegetarian === true) {
    return 'options';
  }
  return 'unknown';
}

function restaurantDescription(restaurant) {
  var vegetarianLabels = {
    vegan: '全素',
    'lacto-ovo': '蛋奶素',
    'five-spice': '五辛素',
    options: '有素食選項',
    none: '無素食選項',
    unknown: '素食資訊未確認'
  };
  var details = [
    restaurant.types.join('、'),
    restaurant.address,
    restaurant.phone,
    vegetarianLabels[getVegetarianLevel(restaurant)],
    Number(restaurant.googleRating)
      ? 'Google 評分 ' + Number(restaurant.googleRating).toFixed(1)
      : '',
    restaurant.tags.join('、'),
    wasRecentlyEaten(restaurant.lastEaten) ? '最近吃過' : ''
  ];

  return details.filter(Boolean).join('・');
}

function renderCustomRestaurants() {
  var list = $('#custom-restaurant-list');
  var i;
  var restaurant;
  var item;
  var copy;
  var name;
  var details;
  var actions;
  var addToWheel;
  var eaten;
  var remove;

  list.textContent = '';
  for (i = 0; i < S.custR.length; i += 1) {
    restaurant = S.custR[i];
    item = document.createElement('li');
    item.className = 'entry-card custom-restaurant-entry';
    copy = document.createElement('div');
    copy.className = 'entry-copy';
    name = document.createElement('strong');
    name.textContent = restaurant.name || '未命名餐廳';
    copy.appendChild(name);
    details = document.createElement('p');
    details.textContent = restaurantDescription(restaurant);
    copy.appendChild(details);

    actions = document.createElement('div');
    actions.className = 'custom-restaurant-actions';
    addToWheel = document.createElement('button');
    addToWheel.className = 'entry-action';
    addToWheel.type = 'button';
    addToWheel.textContent = '加入轉盤';
    addToWheel.setAttribute('data-restaurant-add-wheel', String(i));
    eaten = document.createElement('button');
    eaten.className = 'entry-action';
    eaten.type = 'button';
    eaten.textContent = restaurant.lastEaten === localDateString()
      ? '已記錄今天'
      : '今天吃過';
    eaten.disabled = restaurant.lastEaten === localDateString();
    eaten.setAttribute('data-restaurant-eaten', String(i));
    remove = document.createElement('button');
    remove.className = 'entry-action';
    remove.type = 'button';
    remove.textContent = '刪除';
    remove.setAttribute('data-restaurant-remove', String(i));
    remove.setAttribute('aria-label', '刪除餐廳 ' + restaurant.name);
    actions.appendChild(addToWheel);
    actions.appendChild(eaten);
    actions.appendChild(remove);
    item.appendChild(copy);
    item.appendChild(actions);
    list.appendChild(item);
  }
  setHidden('custom-restaurant-empty', S.custR.length > 0);
}

function buildRestaurantData(name, types, address, phone, vegetarianLevel, tags, place) {
  return {
    id: createCustomId(),
    name: name,
    type: types[0],
    types: types,
    address: address,
    phone: phone,
    vegetarianLevel: vegetarianLevel,
    vegetarian: [
      'vegan', 'lacto-ovo', 'five-spice', 'options'
    ].indexOf(vegetarianLevel) !== -1,
    tags: tags,
    lastEaten: '',
    googleRating: place ? place.rating : null,
    googleRatingCount: place ? place.ratingCount : null,
    mapUrl: place ? place.mapUrl : ''
  };
}

function addGoogleRestaurant(place, types) {
  var level = place.vegetarian === true
    ? 'options'
    : place.vegetarian === false
      ? 'none'
      : 'unknown';
  var restaurant = buildRestaurantData(
    place.name,
    types,
    place.address || '',
    place.phone || '',
    level,
    [],
    place
  );

  S.custR.push(restaurant);
  if (!save()) {
    S.custR.pop();
    return;
  }
  renderCustomRestaurants();
  toast('已加入餐廳：' + restaurant.name);
}

document.addEventListener('submit', function (event) {
  var form = event.target;
  var formData;
  var wheelName;
  var wheel;
  var optionLabel;
  var types;
  var name;
  var tags;
  var restaurant;

  if (form.id === 'custom-wheel-form') {
    event.preventDefault();
    wheelName = String(new FormData(form).get('name') || '').trim();
    if (!wheelName) {
      toast('請輸入轉盤名稱。');
      return;
    }
    addCustomWheel(wheelName);
    form.reset();
    return;
  }
  if (form.id === 'custom-wheel-option-form') {
    event.preventDefault();
    wheel = getSelectedCustomWheel();
    optionLabel = $('#custom-wheel-option').value.trim();
    if (!wheel || !optionLabel) {
      toast('請先選擇轉盤並輸入選項。');
      return;
    }
    wheel.options.push({
      id: createCustomId(),
      label: optionLabel,
      emoji: $('#custom-wheel-emoji').value.trim()
    });
    if (!save()) {
      wheel.options.pop();
      renderCustomWheel();
      return;
    }
    renderCustomWheel();
    form.reset();
    return;
  }
  if (form.id !== 'restaurant-form') {
    return;
  }

  event.preventDefault();
  formData = new FormData(form);
  types = getRestaurantTypes();
  name = String(formData.get('name') || '').trim();
  if (!name || !types.length) {
    toast('請填寫店名並至少選擇一個餐廳類型。');
    return;
  }
  tags = String(formData.get('tags') || '').split(',')
    .map(function (tag) { return tag.trim(); })
    .filter(Boolean);
  restaurant = buildRestaurantData(
    name,
    types,
    String(formData.get('address') || '').trim(),
    String(formData.get('phone') || '').trim(),
    String(formData.get('vegetarianLevel') || 'unknown'),
    tags,
    null
  );
  S.custR.push(restaurant);
  if (!save()) {
    S.custR.pop();
    return;
  }
  renderCustomRestaurants();
  form.reset();
  $('#other-restaurant-type-wrap').classList.add('hidden');
  $('#other-restaurant-type').required = false;
  $('#restaurant-submit').disabled = false;
  toast('已新增餐廳：' + restaurant.name);
});

document.addEventListener('change', function (event) {
  var target = event.target;
  var wheel = getSelectedCustomWheel();
  var previousValue;

  if (target.id === 'custom-wheel-select') {
    S.selectedCustomWheelId = target.value;
    save();
    renderCustomWheel();
    return;
  }
  if (target.id === 'custom-wheel-emojis' && wheel) {
    previousValue = wheel.showEmoji;
    wheel.showEmoji = target.checked;
    if (!save()) {
      wheel.showEmoji = previousValue;
      target.checked = previousValue;
    }
    return;
  }
  if (target.name === 'types') {
    var isOther = $('#restaurant-type-other').checked;
    $('#other-restaurant-type-wrap').classList.toggle('hidden', !isOther);
    $('#other-restaurant-type').required = isOther;
    if (isOther) {
      $('#other-restaurant-type').focus();
    }
  }
});

document.addEventListener('click', function (event) {
  var target = event.target;
  var wheel = getSelectedCustomWheel();
  var template;
  var index;
  var restaurant;
  var selectedWheel;
  var previousValue;

  if (target.hasAttribute('data-wheel-template')) {
    template = CUSTOM_WHEEL_TEMPLATES[target.getAttribute('data-wheel-template')];
    if (template) {
      addCustomWheel(template.name, template);
    }
    return;
  }
  if (target.id === 'spin-custom-wheel') {
    if (!wheel) {
      toast('請先建立自製轉盤。');
    } else {
      startCustomWheel(wheel);
    }
    return;
  }
  if (target.hasAttribute('data-wheel-option-remove')) {
    index = Number(target.getAttribute('data-wheel-option-remove'));
    if (wheel && index >= 0 && index < wheel.options.length) {
      var removedOption = wheel.options.splice(index, 1)[0];
      if (!save()) {
        wheel.options.splice(index, 0, removedOption);
      }
      renderCustomWheel();
    }
    return;
  }
  if (target.id === 'delete-custom-wheel') {
    if (!wheel) {
      return;
    }
    index = S.customWheels.indexOf(wheel);
    previousValue = S.selectedCustomWheelId;
    S.customWheels.splice(index, 1);
    S.selectedCustomWheelId = S.customWheels.length ? S.customWheels[0].id : '';
    if (!save()) {
      S.customWheels.splice(index, 0, wheel);
      S.selectedCustomWheelId = previousValue;
    }
    renderCustomWheel();
    return;
  }
  if (target.hasAttribute('data-restaurant-add-wheel')) {
    index = Number(target.getAttribute('data-restaurant-add-wheel'));
    restaurant = S.custR[index];
    selectedWheel = getSelectedCustomWheel();
    if (!restaurant || !selectedWheel) {
      toast('請先建立自製轉盤，再加入餐廳。');
      return;
    }
    if (!restaurant.id) {
      restaurant.id = createCustomId();
    }
    if (selectedWheel.options.some(function (option) {
      return option.restaurantId === restaurant.id;
    })) {
      toast('這家餐廳已經在目前轉盤裡。');
      return;
    }
    selectedWheel.options.push({
      id: createCustomId(),
      label: restaurant.name,
      emoji: '🍽️',
      restaurantId: restaurant.id
    });
    if (!save()) {
      selectedWheel.options.pop();
      return;
    }
    renderCustomWheel();
    toast('已加入「' + restaurant.name + '」到轉盤。');
    return;
  }
  if (target.hasAttribute('data-restaurant-eaten')) {
    index = Number(target.getAttribute('data-restaurant-eaten'));
    restaurant = S.custR[index];
    if (!restaurant) {
      return;
    }
    previousValue = restaurant.lastEaten;
    restaurant.lastEaten = localDateString();
    if (!save()) {
      restaurant.lastEaten = previousValue;
      return;
    }
    renderCustomRestaurants();
    toast('已記錄今天吃過，轉盤會先略過一天。');
    return;
  }
  if (target.hasAttribute('data-restaurant-remove')) {
    index = Number(target.getAttribute('data-restaurant-remove'));
    if (index >= 0 && index < S.custR.length) {
      var removedRestaurant = S.custR.splice(index, 1)[0];
      if (!save()) {
        S.custR.splice(index, 0, removedRestaurant);
        return;
      }
      renderCustomRestaurants();
    }
  }
});

document.addEventListener('submit', function (event) {
  var form = event.target;
  var status;
  var results;

  if (form.id !== 'google-restaurant-search') {
    return;
  }
  event.preventDefault();
  status = $('#google-restaurant-search-status');
  results = $('#google-restaurant-results');
  results.textContent = '';
  GOOGLE_PLACE_RESULTS = [];
  setHidden('google-restaurant-results', true);
  status.textContent = '正在搜尋 Google 店家…';
  setHidden('google-restaurant-search-status', false);
  searchGoogleRestaurants($('#google-restaurant-query').value.trim()).then(function (places) {
    var i;
    var item;
    var copy;
    var title;
    var details;
    var addButton;
    var fillButton;

    if (!places.length) {
      status.textContent = '找不到結果，請試著加上地區。';
      return;
    }
    GOOGLE_PLACE_RESULTS = places;
    for (i = 0; i < places.length; i += 1) {
      item = document.createElement('li');
      item.className = 'entry-card google-place-result';
      copy = document.createElement('div');
      copy.className = 'entry-copy';
      title = document.createElement('strong');
      title.textContent = places[i].name;
      copy.appendChild(title);
      details = document.createElement('p');
      details.textContent = [
        places[i].address,
        places[i].phone,
        places[i].rating ? 'Google 評分 ' + places[i].rating.toFixed(1) : ''
      ].filter(Boolean).join('・');
      copy.appendChild(details);

      addButton = document.createElement('button');
      addButton.className = 'entry-action';
      addButton.type = 'button';
      addButton.textContent = '直接加入';
      addButton.setAttribute('data-google-place-add', String(i));
      fillButton = document.createElement('button');
      fillButton.className = 'entry-action';
      fillButton.type = 'button';
      fillButton.textContent = '帶入表單';
      fillButton.setAttribute('data-google-place', String(i));
      item.appendChild(copy);
      item.appendChild(addButton);
      item.appendChild(fillButton);
      results.appendChild(item);
    }
    status.textContent = '選擇店家後可直接加入，也能帶入表單補標籤。';
    setHidden('google-restaurant-results', false);
  }).catch(function (error) {
    status.textContent = error.message || 'Google 搜尋失敗，請稍後重試。';
  });
});

document.addEventListener('click', function (event) {
  var button = event.target;
  var index;
  var place;
  var types;
  var level;

  if (button.hasAttribute('data-google-place-add')) {
    index = Number(button.getAttribute('data-google-place-add'));
    place = GOOGLE_PLACE_RESULTS[index];
    types = getRestaurantTypes();
    if (!place) {
      toast('搜尋結果已失效，請重新搜尋。');
      return;
    }
    if (!types.length) {
      toast('請先至少選擇一個餐廳類型。');
      if ($('#restaurant-type-other').checked) {
        $('#other-restaurant-type').focus();
      } else {
        $('#restaurant-type-options input[name="types"]').focus();
      }
      return;
    }
    addGoogleRestaurant(place, types);
    return;
  }
  if (!button.hasAttribute('data-google-place')) {
    return;
  }
  index = Number(button.getAttribute('data-google-place'));
  place = GOOGLE_PLACE_RESULTS[index];
  if (!place) {
    toast('搜尋結果已失效，請重新搜尋。');
    return;
  }
  $('#restaurant-name').value = place.name;
  $('#restaurant-address').value = place.address || '';
  $('#restaurant-phone').value = place.phone || '';
  level = place.vegetarian === true
    ? 'options'
    : place.vegetarian === false
      ? 'none'
      : 'unknown';
  $('#restaurant-vegetarian').value = level;
  $('#restaurant-name').focus();
  toast('已帶入 Google 資料，確認類型後即可新增。');
});

CATEGORY_CONFIG_PROMISE.then(function (categories) {
  renderRestaurantTypes(categories);
}).catch(function (error) {
  console.error('無法載入餐廳類型。', error);
  toast('餐廳類型載入失敗，請重新整理頁面。');
});

renderCustomWheel();
renderCustomRestaurants();

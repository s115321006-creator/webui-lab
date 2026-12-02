/* 這個檔案負責依照篩選條件整理料理類型、繪製轉盤與抽出結果。 */
var WHEEL_CATALOG = [];
var WHEEL_OPTIONS = [];
var wheelRotation = 0;
var wheelIsSpinning = false;
var selectedWheelCategory = null;
var customWheelActive = false;
var CUSTOM_WHEEL_COLORS = [
  '#277da1', '#43aa8b', '#90be6d', '#f9c74f', '#f9844a', '#f94144'
];

function getWheelOptions() {
  var options = [];
  var i;
  var category;

  for (i = 0; i < WHEEL_CATALOG.length; i += 1) {
    category = WHEEL_CATALOG[i];
    if ((category.meatOnly && F.meat !== 'meat') ||
      (F.meat === 'veg' && !category.vegetarian)) {
      continue;
    }

    if (category.staples.some(function (staple) {
      return F.stp.indexOf(staple) !== -1;
    })) {
      options.push(category);
    }
  }

  return options;
}

function createSvgElement(name, attributes) {
  var element = document.createElementNS('http://www.w3.org/2000/svg', name);
  var attribute;

  for (attribute in attributes) {
    if (Object.prototype.hasOwnProperty.call(attributes, attribute)) {
      element.setAttribute(attribute, attributes[attribute]);
    }
  }

  return element;
}

function renderWheel() {
  var graphic = $('#wheel-graphic');
  var center = 180;
  var radius = 176;
  var labelRadius = radius * 0.66;
  var segmentAngle = 360 / WHEEL_OPTIONS.length;
  var i;
  var startAngle;
  var endAngle;
  var middleAngle;
  var uprightAngle;
  var startRadians;
  var endRadians;
  var labelRadians;
  var labelX;
  var labelY;
  var wheelLabel;
  var path;
  var label;
  var largeArc;

  graphic.textContent = '';

  for (i = 0; i < WHEEL_OPTIONS.length; i += 1) {
    startAngle = -90 + i * segmentAngle;
    endAngle = startAngle + segmentAngle;
    middleAngle = (startAngle + endAngle) / 2;
    uprightAngle = middleAngle > 90 && middleAngle < 270 ? middleAngle + 180 : middleAngle;
    startRadians = startAngle * Math.PI / 180;
    endRadians = endAngle * Math.PI / 180;
    labelRadians = middleAngle * Math.PI / 180;
    labelX = center + labelRadius * Math.cos(labelRadians);
    labelY = center + labelRadius * Math.sin(labelRadians);
    largeArc = segmentAngle > 180 ? 1 : 0;

    path = createSvgElement('path', {
      d: 'M ' + center + ' ' + center + ' L ' +
        (center + radius * Math.cos(startRadians)) + ' ' +
        (center + radius * Math.sin(startRadians)) +
        ' A ' + radius + ' ' + radius + ' 0 ' + largeArc + ' 1 ' +
        (center + radius * Math.cos(endRadians)) + ' ' +
        (center + radius * Math.sin(endRadians)) + ' Z',
      fill: WHEEL_OPTIONS[i].color ||
        CUSTOM_WHEEL_COLORS[i % CUSTOM_WHEEL_COLORS.length],
      class: 'wheel-segment'
    });
    graphic.appendChild(path);

    label = createSvgElement('text', {
      x: labelX,
      y: labelY,
      class: 'wheel-label',
      'text-anchor': 'middle',
      'dominant-baseline': 'central',
      transform: 'rotate(' + uprightAngle + ' ' + labelX + ' ' + labelY + ')',
      'font-size': String(Math.min(15, (radius - labelRadius) * 1.8 /
        (WHEEL_OPTIONS[i].label.length + (WHEEL_OPTIONS[i].emoji ? 2 : 0))))
    });
    wheelLabel = WHEEL_OPTIONS[i].emoji && WHEEL_OPTIONS[i].showEmoji !== false
      ? WHEEL_OPTIONS[i].emoji + ' ' + WHEEL_OPTIONS[i].label
      : WHEEL_OPTIONS[i].label;
    label.textContent = wheelLabel;
    graphic.appendChild(label);
  }

  graphic.appendChild(createSvgElement('circle', {
    cx: center,
    cy: center,
    r: 16,
    fill: '#17251f'
  }));
  graphic.setAttribute('aria-label', '餐點轉盤，共 ' + WHEEL_OPTIONS.length + ' 種料理類型');
}

function finishSpin(index, button, graphic, result) {
  var option = WHEEL_OPTIONS[index];

  graphic.classList.remove('is-spinning');
  button.disabled = false;
  button.textContent = '不喜歡，重轉';
  result.textContent = '今天吃：' + option.label + '！';
  selectedWheelCategory = option;
  $('#wheel-result-actions').classList.toggle('is-custom', customWheelActive);
  setHidden('find-restaurants', customWheelActive);
  graphic.setAttribute('aria-label', '抽中' + option.label);
  setHidden('wheel-result-actions', false);
  wheelIsSpinning = false;
}

function spinWheel() {
  var button = $('#spin-again');
  var graphic = $('#wheel-graphic');
  var result = $('#wheel-result');
  var selectedIndex;
  var currentRotation;
  var targetRotation;
  var adjustment;
  var completed = false;

  if (wheelIsSpinning || !WHEEL_OPTIONS.length) {
    return;
  }

  wheelIsSpinning = true;
  selectedIndex = Math.floor(Math.random() * WHEEL_OPTIONS.length);
  currentRotation = ((wheelRotation % 360) + 360) % 360;
  targetRotation = (360 - (selectedIndex + 0.5) * 360 / WHEEL_OPTIONS.length) % 360;
  adjustment = (targetRotation - currentRotation + 360) % 360;
  wheelRotation += 360 * 5 + adjustment;

  button.disabled = true;
  setHidden('wheel-result-actions', true);
  button.textContent = '轉盤旋轉中…';
  result.textContent = '正在幫你挑選…';
  graphic.setAttribute('aria-label', '轉盤旋轉中');
  graphic.classList.add('is-spinning');
  graphic.addEventListener('transitionend', function onSpinEnd(event) {
    if (event.target !== graphic || completed) {
      return;
    }

    completed = true;
    graphic.removeEventListener('transitionend', onSpinEnd);
    finishSpin(selectedIndex, button, graphic, result);
  });

  graphic.getBoundingClientRect();
  graphic.style.transform = 'rotate(' + wheelRotation + 'deg)';

  window.setTimeout(function () {
    if (!completed) {
      completed = true;
      finishSpin(selectedIndex, button, graphic, result);
    }
  }, 4600);
}

$('#start-spin').addEventListener('click', function () {
  var options = getWheelOptions();

  if (!F.stp.length) {
    toast('請至少選擇一種主食，再開始轉。');
    return;
  }

  if (!options.length) {
    toast('目前的葷素與主食條件找不到餐點，請調整篩選。');
    return;
  }

  WHEEL_OPTIONS = options;
  customWheelActive = false;
  $('#wheel-title').textContent = '轉盤';
  $('#wheel-back').setAttribute('data-go', 'filter');
  $('#wheel-back').setAttribute('aria-label', '返回篩選');
  $('#wheel-filter-button').setAttribute('data-go', 'filter');
  setHidden('wheel-filter-button', false);
  $('#wheel-result-actions').classList.remove('is-custom');
  $('#wheel-intro').textContent = '轉盤停下來時，指針指到的就是今天的選擇！';
  renderWheel();
  go('wheel');
  spinWheel();
});

$('#spin-again').addEventListener('click', spinWheel);

function startCustomWheel(wheel) {
  var activeOptions = wheel.options.filter(function (option) {
    var linkedRestaurant;
    if (!option.restaurantId) {
      return true;
    }
    linkedRestaurant = S.custR.filter(function (restaurant) {
      return restaurant.id === option.restaurantId;
    })[0];
    if (!linkedRestaurant || !linkedRestaurant.lastEaten) {
      return true;
    }
    return !wasRecentlyEaten(linkedRestaurant.lastEaten);
  });

  if (!activeOptions.length) {
    toast('轉盤裡的餐廳最近都吃過了，請稍後再轉。');
    return;
  }

  customWheelActive = true;
  WHEEL_OPTIONS = activeOptions.map(function (option, index) {
    return {
      label: option.label,
      emoji: option.emoji,
      showEmoji: wheel.showEmoji,
      color: CUSTOM_WHEEL_COLORS[index % CUSTOM_WHEEL_COLORS.length]
    };
  });
  $('#wheel-title').textContent = wheel.name;
  $('#wheel-back').setAttribute('data-go', 'custom');
  $('#wheel-back').setAttribute('aria-label', '返回自製轉盤');
  setHidden('wheel-filter-button', true);
  $('#wheel-intro').textContent = '自製轉盤・' + wheel.name;
  setHidden('wheel-result-actions', true);
  renderWheel();
  go('wheel');
  spinWheel();
}

// 等共用分類檔載入後再建立轉盤，畫面和後端搜尋會使用同一份分類設定。
CATEGORY_CONFIG_PROMISE.then(function (categories) {
  WHEEL_CATALOG = categories.map(function (category) {
    return {
      label: category.name,
      color: category.color,
      staples: category.staples,
      vegetarian: category.vegetarian,
      meatOnly: category.meatOnly,
      vegetarianOnly: category.vegetarianOnly
    };
  });
  WHEEL_OPTIONS = getWheelOptions();
  renderWheel();
}).catch(function (error) {
  console.error('無法載入料理分類。', error);
  toast('料理分類載入失敗，請重新整理頁面。');
});

/**
 * universal-ysdk-shim.js — Pure Hardened Yandex Games SDK + Native Cordova Ad Bridge Polyfill
 * - 100% dedicated to Ads & Yandex Games SDK (zero Reskin/WebGL preserveDrawingBuffer side effects)
 * - Prevents all missing-method freezes (payments, leaderboards, player, deviceInfo, adv, features)
 * - Automatically mutes/unmutes WebAudio (AudioContext) and HTML5 <audio>/<video> during fullscreen/rewarded ads
 * - Prevents cold-start collision between AppOpen and early boot Interstitials
 * - Locks window.YaGames against external script overwrites and provides Unity YG global fallbacks
 */
(function () {

  /* =====================================================================
   * INSTANT-GAMES-BRIDGE (Playgama / InstantGamesBridge) PLATFORM FIX
   * يضمن أن instant-games-bridge.js يتعرّف دائماً على المنصة كـ YANDEX
   * (بدلاً من السقوط في MOCK التي ترجع FAILED لكل الإعلانات على localhost!)
   * عبر إضافة #yandex في الـ hash قبل تهيئة الجسر، بالإضافة إلى اعتراض bridge.advertisement.
   * ===================================================================== */
  (function installInstantGamesBridgeFix() {
    try {
      if (typeof window !== "undefined" && window.location && (!window.location.hash || window.location.hash.indexOf("yandex") === -1)) {
        if (window.history && typeof window.history.replaceState === "function") {
          var sep = window.location.hash ? (window.location.hash + "&yandex=1") : "#yandex=1";
          window.history.replaceState(null, "", window.location.pathname + window.location.search + sep);
        } else {
          window.location.hash = "yandex=1";
        }
      }
    } catch (e) {}
  })();


  'use strict';
  if (typeof window === 'undefined') return;
  if (window.__UNIVERSAL_YSDK_SHIM__) return;
  window.__UNIVERSAL_YSDK_SHIM__ = true;

  // 1. WebAudio & HTML5 Media Auto-Mute Manager during Fullscreen / Rewarded Ads
  var trackedAudioContexts = [];
  var isAdAudioMuted = false;

  function patchAudioContext(CtorName) {
    var OrigAC = window[CtorName];
    if (typeof OrigAC !== 'function' || OrigAC.__uad_patched__) return;
    function PatchedAudioContext(opts) {
      var ctx = opts !== undefined ? new OrigAC(opts) : new OrigAC();
      if (trackedAudioContexts.indexOf(ctx) === -1) trackedAudioContexts.push(ctx);
      if (isAdAudioMuted && ctx && ctx.state === 'running' && typeof ctx.suspend === 'function') {
        try { ctx.__mutedByAd = true; ctx.suspend(); } catch (e) {}
      }
      return ctx;
    }
    PatchedAudioContext.prototype = OrigAC.prototype;
    try { Object.setPrototypeOf(PatchedAudioContext, OrigAC); } catch (e) {}
    PatchedAudioContext.__uad_patched__ = true;
    window[CtorName] = PatchedAudioContext;
  }
  patchAudioContext('AudioContext');
  patchAudioContext('webkitAudioContext');

  function setGameAudioMuted(mute) {
    isAdAudioMuted = !!mute;
    // A) Suspend / Resume WebAudio contexts
    for (var i = 0; i < trackedAudioContexts.length; i++) {
      var ctx = trackedAudioContexts[i];
      if (!ctx) continue;
      try {
        if (mute) {
          if (ctx.state === 'running' && typeof ctx.suspend === 'function') {
            ctx.__mutedByAd = true;
            ctx.suspend();
          }
        } else {
          if (ctx.__mutedByAd && typeof ctx.resume === 'function') {
            ctx.__mutedByAd = false;
            ctx.resume();
          }
        }
      } catch (e) {}
    }
    // B) Mute / Unmute HTML5 <audio> and <video> elements
    if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
      try {
        var mediaEls = document.querySelectorAll('audio, video');
        for (var j = 0; j < mediaEls.length; j++) {
          var el = mediaEls[j];
          if (!el) continue;
          if (mute) {
            if (!el.muted) {
              el.__mutedByAd = true;
              el.muted = true;
            }
          } else {
            if (el.__mutedByAd) {
              el.__mutedByAd = false;
              el.muted = false;
            }
          }
        }
      } catch (e) {}
    }
  }
  window.__UAD_SET_AUDIO_MUTED__ = setGameAudioMuted;

  // 1-B. Safe Analytics & Tracking No-Op Stubs (prevents ReferenceError freezes when trackers are sanitized)
  var ANALYTICS_STUBS = ['ym', 'gtag', 'GameAnalytics', 'firebaseLogEvent', 'firebaseLogEventWithParams'];
  for (var aIdx = 0; aIdx < ANALYTICS_STUBS.length; aIdx++) {
    var aName = ANALYTICS_STUBS[aIdx];
    if (typeof window[aName] === 'undefined') {
      window[aName] = function () {};
    }
  }

  // 1-C. Mobile WebView Game Surface Protection (prevents Android long-press context menu & text selection on virtual joysticks)
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('contextmenu', function (e) {
      if (e && typeof e.preventDefault === 'function') e.preventDefault();
    }, { passive: false });
  }
  function injectMobileGameSurfaceCss() {
    try {
      if (typeof document === 'undefined' || !document.head || document.getElementById('__uad_mobile_surface_css__')) return;
      var st = document.createElement('style');
      st.id = '__uad_mobile_surface_css__';
      st.textContent = 'html,body,canvas{-webkit-touch-callout:none;-webkit-user-select:none;user-select:none;overscroll-behavior:none;-webkit-tap-highlight-color:transparent;}';
      document.head.appendChild(st);
    } catch (e) {}
  }
  injectMobileGameSurfaceCss();
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('DOMContentLoaded', injectMobileGameSurfaceCss);
  }

  // 2. Runtime Ad/Tracker DOM Purifier Guard
  var BLOCKED_AD_DOMAINS = [
    'yandex.ru/ads', 'yandex.com/ads', 'an.yandex.ru', 'mc.yandex.ru',
    'googlesyndication.com', 'doubleclick.net', 'google-analytics.com',
    'googletagmanager.com', 'gameanalytics.com'
  ];
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    var origCreateElement = document.createElement.bind(document);
    document.createElement = function (tagName) {
      var el = origCreateElement(tagName);
      if (tagName && typeof tagName === 'string') {
        var lower = tagName.toLowerCase();
        if ((lower === 'script' || lower === 'iframe') && el && typeof el.setAttribute === 'function') {
          var origSetAttr = el.setAttribute.bind(el);
          el.setAttribute = function (name, val) {
            if (name === 'src' && typeof val === 'string') {
              for (var i = 0; i < BLOCKED_AD_DOMAINS.length; i++) {
                if (val.indexOf(BLOCKED_AD_DOMAINS[i]) !== -1) {
                  console.log('[AdsShim Purifier] Blocked external ad/tracker:', val);
                  return;
                }
              }
            }
            return origSetAttr(name, val);
          };
        }
      }
      return el;
    };
  }

  // 3. Unified Ad Dispatcher with Cold-Start AppOpen Protection, Re-Entrancy Lock & Audio/Event Bus
  var startupTime = Date.now();
  var lastAnyAdActivityTs = Date.now();
  var COLD_START_APPOPEN_WINDOW_MS = 12000;
  var FALLBACK_IDLE_AD_MS = 90000;
  var shimAdInFlight = false;
  var ysdkListeners = {};

  function onYsdkEvent(evName, fn) {
    if (!evName || typeof fn !== 'function') return;
    if (!ysdkListeners[evName]) ysdkListeners[evName] = [];
    if (ysdkListeners[evName].indexOf(fn) === -1) ysdkListeners[evName].push(fn);
  }

  function offYsdkEvent(evName, fn) {
    if (!evName || !ysdkListeners[evName]) return;
    if (!fn) { ysdkListeners[evName] = []; return; }
    var idx = ysdkListeners[evName].indexOf(fn);
    if (idx !== -1) ysdkListeners[evName].splice(idx, 1);
  }

  function emitYsdkEvent(evName) {
    var list = ysdkListeners[evName];
    if (!list || !list.length) return;
    for (var i = 0; i < list.length; i++) {
      try { list[i](); } catch (e) {}
    }
  }

  function fireAdManager(type, reason, cbs) {
    cbs = cbs || {};
    var bridgeInFlight = (typeof window.__UAD_IS_IN_FLIGHT === 'function' && window.__UAD_IS_IN_FLIGHT());
    if (shimAdInFlight || bridgeInFlight) {
      if (type !== 'rewarded') {
        try { if (typeof cbs.onClose === 'function') cbs.onClose(false); } catch (e) {}
        return;
      }
    }
    shimAdInFlight = true;
    var elapsed = Date.now() - startupTime;
    lastAnyAdActivityTs = Date.now();

    function finishClose(wasShown, isRewarded) {
      if (cbs.__closed) return;
      cbs.__closed = true;
      shimAdInFlight = false;
      setGameAudioMuted(false);
      emitYsdkEvent('game_api_resume');
      if (isRewarded) {
        try { if (typeof cbs.onRewarded === 'function') cbs.onRewarded(); } catch (e) {}
      }
      try { if (typeof cbs.onClose === 'function') cbs.onClose(wasShown !== false); } catch (e) {}
      try {
        if (typeof window.FocusGame === 'function') {
          window.FocusGame();
        } else {
          if (typeof window.focus === 'function') window.focus();
          if (typeof document !== 'undefined' && typeof document.querySelector === 'function') {
            var c = document.querySelector('canvas');
            if (c && typeof c.focus === 'function') c.focus();
          }
        }
      } catch (e) {}
    }

    setGameAudioMuted(true);
    emitYsdkEvent('game_api_pause');
    try { if (typeof cbs.onOpen === 'function') cbs.onOpen(); } catch (e) {}

    // Prevent cold-start interstitial from colliding while AppOpen is pending or just ran
    if (type !== 'rewarded') {
      var appOpenBusy = (typeof window.__UAD_IS_APPOPEN_BUSY__ === 'function' && window.__UAD_IS_APPOPEN_BUSY__());
      if (appOpenBusy || (elapsed < COLD_START_APPOPEN_WINDOW_MS && window.__UAD_APPOPEN_PENDING__)) {
        setTimeout(function () { finishClose(true, false); }, 50);
        return;
      }
    }

    // A) Direct bridge to Cordova Native Ad Plugin (UAD_showRewarded / UAD_showInterstitial)
    if (type === 'rewarded' && typeof window.UAD_showRewarded === 'function') {
      console.log('[AdBridge] Forwarding ysdk showRewardedVideo -> UAD_showRewarded');
      window.UAD_showRewarded(function (rewarded) {
        finishClose(true, !!rewarded);
      });
      return;
    }

    if (type !== 'rewarded' && typeof window.UAD_showInterstitial === 'function') {
      console.log('[AdBridge] Forwarding ysdk showFullscreenAdv -> UAD_showInterstitial');
      window.UAD_showInterstitial(reason || 'ysdk_interstitial', function (shown) {
        finishClose(shown !== false, false);
      });
      return;
    }

    // B) Secondary fallback (AdBreak / AdManager)
    try {
      if (typeof window.AdBreak === 'function') {
        window.AdBreak({
          type: type === 'rewarded' ? 'reward' : 'next',
          name: reason || type,
          beforeAd: function () {},
          afterAd: function () { finishClose(true, type === 'rewarded'); },
          adDismissed: function () { finishClose(false, false); },
          adViewed: function () { finishClose(true, type === 'rewarded'); }
        });
        setTimeout(function () { finishClose(true, type === 'rewarded'); }, 1200);
        return;
      }
      if (window.AdManager) {
        if (type === 'rewarded' && typeof window.AdManager.showRewarded === 'function') {
          window.AdManager.showRewarded(reason || 'ysdk-rewarded', function (r) { finishClose(true, !!r); });
          return;
        } else if (typeof window.AdManager.showInterstitial === 'function') {
          window.AdManager.showInterstitial(reason || 'ysdk-interstitial', function (s) { finishClose(s !== false, false); });
          return;
        }
      }
    } catch (err) {
      console.warn('[UniversalYSDK] Ad hook warning:', err);
    }

    setTimeout(function () {
      finishClose(true, type === 'rewarded');
    }, 150);
  }

  function makeSafeProxy(target) {
    if (typeof Proxy === 'undefined') return target;
    return new Proxy(target, {
      get: function (obj, prop) {
        if (prop in obj) return obj[prop];
        if (prop === 'then' || typeof prop === 'symbol') return undefined;
        return function () {
          return Promise.resolve({});
        };
      }
    });
  }

  var playerStorage = {};
  var playerStats = {};
  try {
    if (typeof localStorage !== 'undefined') {
      playerStorage = JSON.parse(localStorage.getItem('__ysdk_player_data__') || '{}');
      playerStats = JSON.parse(localStorage.getItem('__ysdk_player_stats__') || '{}');
    }
  } catch (e) {}

  var playerObj = makeSafeProxy({
    getMode: function () { return ''; },
    isAuthorized: function () { return true; },
    getPayingStatus: function () { return 'unknown'; },
    getSignature: function () { return ''; },
    getName: function () { return 'Player'; },
    getPhoto: function () { return ''; },
    getUniqueID: function () { return 'local_player_1'; },
    getIDsPerGame: function () { return Promise.resolve([]); },
    getData: function (keys) {
      if (!Array.isArray(keys)) return Promise.resolve(Object.assign({}, playerStorage));
      var res = {};
      keys.forEach(function (k) { if (k in playerStorage) res[k] = playerStorage[k]; });
      return Promise.resolve(res);
    },
    setData: function (data) {
      Object.assign(playerStorage, data || {});
      try { if (typeof localStorage !== 'undefined') localStorage.setItem('__ysdk_player_data__', JSON.stringify(playerStorage)); } catch (e) {}
      return Promise.resolve();
    },
    getStats: function (keys) {
      if (!Array.isArray(keys)) return Promise.resolve(Object.assign({}, playerStats));
      var res = {};
      keys.forEach(function (k) { if (k in playerStats) res[k] = playerStats[k]; });
      return Promise.resolve(res);
    },
    setStats: function (stats) {
      Object.assign(playerStats, stats || {});
      try { if (typeof localStorage !== 'undefined') localStorage.setItem('__ysdk_player_stats__', JSON.stringify(playerStats)); } catch (e) {}
      return Promise.resolve();
    },
    incrementStats: function (increments) {
      Object.keys(increments || {}).forEach(function (k) {
        playerStats[k] = (Number(playerStats[k]) || 0) + (Number(increments[k]) || 0);
      });
      try { if (typeof localStorage !== 'undefined') localStorage.setItem('__ysdk_player_stats__', JSON.stringify(playerStats)); } catch (e) {}
      return Promise.resolve(Object.assign({}, playerStats));
    }
  });

  var paymentsObj = makeSafeProxy({
    getCatalog: function () { return Promise.resolve([]); },
    getPurchases: function () { return Promise.resolve([]); },
    purchase: function (opts) { return Promise.resolve({ productID: (opts && opts.id) || '', purchaseToken: 'tok_local' }); },
    consumePurchase: function () { return Promise.resolve(); }
  });

  var leaderboardsObj = makeSafeProxy({
    getDescription: function (name) {
      return Promise.resolve({
        appID: '0', default: true,
        description: { invert_sort_order: false, score_format: { options: { decimal_offset: 0 }, type: 'numeric' }, type: 'numeric' },
        name: name || 'default', title: { en: name || 'Leaderboard', ru: name || 'Leaderboard' }
      });
    },
    setScore: function (name, score) {
      console.log('[UniversalYSDK] Trigger detected: Leaderboard setScore ->', name, score);
      /* disabled synthetic interstitial: game-call-only */ // fireAdManager('interstitial', 'leaderboard_score_' + (name || 'round_end'), {});
      return Promise.resolve();
    },
    getEntries: function (name) {
      return Promise.resolve({ leaderboard: { name: name || 'default' }, ranges: [], userRank: 1, entries: [] });
    },
    getPlayerEntry: function () {
      return Promise.resolve({
        score: 0, extraData: '', rank: 1,
        player: { getAvatarSrc: function () { return ''; }, getAvatarSrcSet: function () { return ''; }, lang: 'en', publicName: 'Player', uniqueID: 'local_player_1', scopePermissions: {} },
        formattedScore: '0'
      });
    },
    setLeaderboardScore: function (name, score) {
      return leaderboardsObj.setScore(name, score);
    },
    getLeaderboardEntries: function (name, opts) {
      return leaderboardsObj.getEntries(name, opts);
    },
    getLeaderboardPlayerEntry: function (name) {
      return leaderboardsObj.getPlayerEntry(name);
    },
    getLeaderboardDescription: function (name) {
      return leaderboardsObj.getDescription(name);
    }
  });

  var deviceInfoObj = makeSafeProxy({
    type: 'mobile',
    isMobile: function () { return true; },
    isDesktop: function () { return false; },
    isTablet: function () { return false; },
    isTV: function () { return false; }
  });

  var ysdkInstance = makeSafeProxy({
    environment: {
      app: { id: '0' },
      browser: { lang: 'en' },
      i18n: { lang: 'en', tld: 'com' },
      payload: ''
    },
    deviceInfo: deviceInfoObj,
    screen: {
      fullscreen: {
        status: 'on',
        request: function () { return Promise.resolve(); },
        exit: function () { return Promise.resolve(); }
      }
    },
    EVENTS: {
      EXIT: 'EXIT',
      EXIT_FULLSCREEN: 'EXIT_FULLSCREEN',
      HISTORY_BACK: 'HISTORY_BACK',
      ACCOUNT_SELECTION_DIALOG_OPENED: 'ACCOUNT_SELECTION_DIALOG_OPENED',
      ACCOUNT_SELECTION_DIALOG_CLOSED: 'ACCOUNT_SELECTION_DIALOG_CLOSED'
    },
    adv: makeSafeProxy({
      showFullscreenAdv: function (opts) {
        var cbs = (opts && opts.callbacks) || {};
        console.log('[UniversalYSDK] Trigger detected: showFullscreenAdv');
        fireAdManager('interstitial', 'ysdk_fullscreen_adv', cbs);
      },
      showRewardedVideo: function (opts) {
        var cbs = (opts && opts.callbacks) || {};
        console.log('[UniversalYSDK] Trigger detected: showRewardedVideo');
        fireAdManager('rewarded', 'ysdk_rewarded_video', cbs);
      },
      getBannerAdvStatus: function () {
        return Promise.resolve({ stickyAdvIsShowing: !!window.__UAD_BANNER_SHOWING__, reason: '' });
      },
      getBannerAdv: function () {
        return Promise.resolve({ stickyAdvIsShowing: !!window.__UAD_BANNER_SHOWING__, reason: '' });
      },
      showBannerAdv: function () {
        console.log('[UniversalYSDK] Trigger detected: showBannerAdv -> UAD_showBanner');
        window.__UAD_BANNER_SHOWING__ = true;
        try { if (typeof window.UAD_showBanner === 'function') window.UAD_showBanner(); } catch (e) {}
        return Promise.resolve({ stickyAdvIsShowing: true });
      },
      hideBannerAdv: function () {
        console.log('[UniversalYSDK] Trigger detected: hideBannerAdv -> UAD_hideBanner');
        window.__UAD_BANNER_SHOWING__ = false;
        try { if (typeof window.UAD_hideBanner === 'function') window.UAD_hideBanner(); } catch (e) {}
        return Promise.resolve({ stickyAdvIsShowing: false });
      }
    }),
    features: makeSafeProxy({
      LoadingAPI: {
        ready: function () {
          console.log('[UniversalYSDK] LoadingAPI.ready() -> UAD_showBanner + UAD_showAppOpen');
          window.__UAD_BANNER_SHOWING__ = true;
          try { if (typeof window.UAD_showBanner === 'function') window.UAD_showBanner(); } catch (e) {}
          try {
            if (typeof window.UAD_showAppOpen === 'function') {
              setTimeout(function () { window.UAD_showAppOpen(); }, 300);
            }
          } catch (e) {}
        }
      },
      GameplayAPI: {
        start: function () {
          window.__ysdk_gameplay_active = true;
          window.__ysdk_gameplay_start_ts = Date.now();
          console.log('[UniversalYSDK] GameplayAPI.start()');
        },
        stop: function () {
          var elapsed = window.__ysdk_gameplay_active && window.__ysdk_gameplay_start_ts
            ? (Date.now() - window.__ysdk_gameplay_start_ts)
            : 0;
          window.__ysdk_gameplay_active = false;
          if (elapsed >= 8000 && !shimAdInFlight && !(typeof window.__UAD_IS_IN_FLIGHT === 'function' && window.__UAD_IS_IN_FLIGHT())) {
            console.log('[UniversalYSDK] GameplayAPI.stop() after ' + Math.round(elapsed / 1000) + 's -> triggering interstitial');
            /* disabled synthetic interstitial: game-call-only */ // fireAdManager('interstitial', 'ysdk_gameplay_stop', {});
          } else {
            console.log('[UniversalYSDK] GameplayAPI.stop() (elapsed=' + Math.round(elapsed / 1000) + 's, skipped)');
          }
        }
      },
      GamesAPI: {
        getAllGames: function () { return Promise.resolve({ games: [], developerURL: '' }); },
        getGameByID: function () { return Promise.resolve({ isAvailable: false }); }
      }
    }),
    getPlayer: function () { return Promise.resolve(playerObj); },
    getPayments: function () { return Promise.resolve(paymentsObj); },
    getLeaderboards: function () { return Promise.resolve(leaderboardsObj); },
    leaderboards: leaderboardsObj,
    payments: paymentsObj,
    player: playerObj,
    getFlags: function () { return Promise.resolve({}); },
    getStorage: function () { return Promise.resolve(typeof localStorage !== 'undefined' ? localStorage : {}); },
    clipboard: { writeText: function () { return Promise.resolve(); } },
    feedback: {
      canReview: function () { return Promise.resolve({ value: false, reason: 'NO_AUTH' }); },
      requestReview: function () { return Promise.resolve({ feedbackSent: false }); }
    },
    auth: { openAuthDialog: function () { return Promise.resolve(); } },
    shortcut: {
      canShowPrompt: function () { return Promise.resolve({ canShow: false }); },
      showPrompt: function () { return Promise.resolve({ outcome: 'rejected' }); }
    },
    serverTime: function () { return Date.now(); },
    isPaused: function () { return false; },
    isAvailableMethod: function () { return Promise.resolve(true); },
    on: onYsdkEvent,
    off: offYsdkEvent,
    onEvent: onYsdkEvent,
    dispatchEvent: function (ev) {
      var evName = (ev && typeof ev === 'object' && ev.type) ? ev.type : String(ev || '');
      if (evName) emitYsdkEvent(evName);
      return Promise.resolve();
    }
  });

  window.ysdk = ysdkInstance;
  window.YaGames = {
    init: function () {
      window.ysdk = ysdkInstance;
      return Promise.resolve(ysdkInstance);
    }
  };

  try {
    if (window.YaGames && !window.__YSDK_LOCKED__) {
      window.__YSDK_LOCKED__ = true;
      var _lockedYaGames = window.YaGames;
      Object.defineProperty(window, 'YaGames', {
        get: function () { return _lockedYaGames; },
        set: function () { console.log('[UniversalYSDK] Blocked external YaGames overwrite'); },
        configurable: false
      });
    }
  } catch (e) {}

  // 4. Safe Unity YG1 & YG2 Template Global Fallbacks + Pre-Load Message Queue & createUnityInstance Hook
  var yg2PendingQueue = [];
  var yg2FlushTimer = null;
  var yg2WaitTicks = 0;

  function getUnityInstance() {
    return window.ygGameInstance || window.myGameInstance || window.gameInstance || window.unityInstance || window.__uad_unity_instance__ || null;
  }

  function rawSendYg2(inst, method, arg) {
    try {
      if (arg !== undefined) inst.SendMessage('YG2Instance', method, arg);
      else inst.SendMessage('YG2Instance', method);
    } catch (e) {}
  }

  function flushYg2PendingQueue() {
    yg2FlushTimer = null;
    var inst = getUnityInstance();
    if (!inst || typeof inst.SendMessage !== 'function') {
      if (yg2PendingQueue.length > 0) {
        yg2FlushTimer = setTimeout(flushYg2PendingQueue, 100);
      }
      return;
    }
    var isGameReady = (typeof window.initGame === 'undefined') || !!window.initGame || (yg2WaitTicks > 25);
    var remaining = [];
    for (var i = 0; i < yg2PendingQueue.length; i++) {
      var item = yg2PendingQueue[i];
      if (item.method === 'InitSDKComplete' || isGameReady) {
        rawSendYg2(inst, item.method, item.arg);
      } else {
        remaining.push(item);
      }
    }
    yg2PendingQueue = remaining;
    if (yg2PendingQueue.length > 0) {
      yg2WaitTicks++;
      yg2FlushTimer = setTimeout(flushYg2PendingQueue, 100);
    } else {
      yg2WaitTicks = 0;
    }
  }

  function uadYg2Send(method, arg) {
    if (!method) return;
    var inst = getUnityInstance();
    var isGameReady = (typeof window.initGame === 'undefined') || !!window.initGame;
    if (inst && typeof inst.SendMessage === 'function' && yg2PendingQueue.length === 0 && (isGameReady || method === 'InitSDKComplete')) {
      rawSendYg2(inst, method, arg);
      return;
    }
    yg2PendingQueue.push({ method: method, arg: arg });
    if (!yg2FlushTimer) {
      yg2FlushTimer = setTimeout(flushYg2PendingQueue, 80);
    }
  }
  window.__UAD_YG2_SEND__ = uadYg2Send;

  // Hook createUnityInstance if defined now or later to auto-capture unityInstance & flush queued YG2 messages
  var _origCreateUnityInstance = window.createUnityInstance;
  function wrapCreateUnityInstance(fn) {
    if (typeof fn !== 'function' || fn.__uad_wrapped__) return fn;
    var wrapped = function (canvas, config, onProgress) {
      var p = fn.apply(this, arguments);
      if (p && typeof p.then === 'function') {
        return p.then(function (inst) {
          window.__uad_unity_instance__ = inst;
          if (!window.ygGameInstance) window.ygGameInstance = inst;
          if (!window.myGameInstance) window.myGameInstance = inst;
          setTimeout(flushYg2PendingQueue, 50);
          return inst;
        });
      }
      return p;
    };
    wrapped.__uad_wrapped__ = true;
    return wrapped;
  }
  if (typeof _origCreateUnityInstance === 'function') {
    window.createUnityInstance = wrapCreateUnityInstance(_origCreateUnityInstance);
  } else {
    try {
      var _cuiVal = undefined;
      Object.defineProperty(window, 'createUnityInstance', {
        get: function () { return _cuiVal; },
        set: function (v) { _cuiVal = wrapCreateUnityInstance(v); },
        configurable: true
      });
    } catch (e) {}
  }

  function sendUnityMsg(obj, method, param) {
    try {
      var inst = getUnityInstance();
      if (inst && typeof inst.SendMessage === 'function') {
        if (param !== undefined) inst.SendMessage(obj, method, param);
        else inst.SendMessage(obj, method);
      }
    } catch (e) {}
  }

  function sendUnityAdEvent(yg1Method, yg1Arg, yg2Method, yg2Arg) {
    try {
      if (typeof window.YG2Instance === 'function' && yg2Method) {
        if (yg2Arg !== undefined) window.YG2Instance(yg2Method, yg2Arg);
        else window.YG2Instance(yg2Method);
      }
    } catch (e) {}
    if (yg1Method) {
      sendUnityMsg('YandexGame', yg1Method, yg1Arg);
    }
  }

  function isHollowOrMissingAdFn(fn) {
    if (typeof fn !== 'function') return true;
    try {
      var src = Function.prototype.toString.call(fn);
      return !(/ysdk|showFullscreenAdv|showRewardedVideo|showBannerAdv|UAD_show|AdManager|AdBreak|SendMessage|YG2Instance/i.test(src));
    } catch (e) {
      return false;
    }
  }

  function installUnityYGFallbacks() {
    if (isHollowOrMissingAdFn(window.FullAdShow)) {
      window.FullAdShow = function () {
        ysdkInstance.adv.showFullscreenAdv({
          callbacks: {
            onOpen: function () { sendUnityAdEvent('OpenFullAd', undefined, 'OpenInterAdv', undefined); },
            onClose: function (wasShown) {
              var flag = wasShown ? 'true' : 'false';
              sendUnityAdEvent('CloseFullAd', flag, 'CloseInterAdv', flag);
            }
          }
        });
      };
    }
    if (isHollowOrMissingAdFn(window.InterAdvShow)) {
      window.InterAdvShow = window.FullAdShow;
    }
    if (isHollowOrMissingAdFn(window.RewardedShow)) {
      window.RewardedShow = function (id) {
        ysdkInstance.adv.showRewardedVideo({
          callbacks: {
            onOpen: function () { sendUnityAdEvent('OpenVideo', undefined, 'OpenRewardedAdv', undefined); },
            onRewarded: function () { sendUnityAdEvent('RewardVideo', id, 'RewardAdv', id); },
            onClose: function () { sendUnityAdEvent('CloseVideo', undefined, 'CloseRewardedAdv', undefined); }
          }
        });
      };
    }
    if (isHollowOrMissingAdFn(window.RewardedAdvShow)) {
      window.RewardedAdvShow = window.RewardedShow;
    }
    if (isHollowOrMissingAdFn(window.StickyAdActivity)) {
      window.StickyAdActivity = function (show) {
        if (show) ysdkInstance.adv.showBannerAdv();
        else ysdkInstance.adv.hideBannerAdv();
      };
    }
    var extraInter = ['InterstitialAdvShow', 'ShowFullscreenAd', '_FullAdShow', '_InterstitialAdvShow_js', 'playgama_bridge_advertisement_show_interstitial', 'instant_games_bridge_advertisement_show_interstitial'];
    for (var i = 0; i < extraInter.length; i++) {
      if (isHollowOrMissingAdFn(window[extraInter[i]])) window[extraInter[i]] = window.FullAdShow;
    }
    var extraRew = ['ShowRewardedAd', '_RewardedShow', '_RewardedAdvShow_js', 'playgama_bridge_advertisement_show_rewarded', 'instant_games_bridge_advertisement_show_rewarded'];
    for (var j = 0; j < extraRew.length; j++) {
      if (isHollowOrMissingAdFn(window[extraRew[j]])) window[extraRew[j]] = window.RewardedShow;
    }
  }

  window.__UAD_INSTALL_FALLBACKS__ = installUnityYGFallbacks;
  if (typeof document !== 'undefined' && (document.readyState === 'interactive' || document.readyState === 'complete')) {
    installUnityYGFallbacks();
  }
  // 5. Smart 90s Fallback Interstitial on UI Transition Buttons (for games with 0 native interstitial calls)
  function checkFallbackTransitionInteraction(targetEl) {
    if (Date.now() - lastAnyAdActivityTs < FALLBACK_IDLE_AD_MS) return false;
    if (typeof window.__UAD_IS_IN_FLIGHT === 'function' && window.__UAD_IS_IN_FLIGHT()) return false;
    var el = targetEl;
    var depth = 0;
    while (el && depth < 4) {
      var tag = (el.tagName || '').toLowerCase();
      var idCls = ((el.id || '') + ' ' + (typeof el.className === 'string' ? el.className : '') + ' ' + (el.textContent || '')).slice(0, 200);
      if (tag === 'button' || tag === 'a' || /retry|restart|next|menu|again|continue|home|lose|win|result|заново|меню|далее|повтор/i.test(idCls)) {
        lastAnyAdActivityTs = Date.now();
        /* disabled synthetic interstitial: game-call-only */ // fireAdManager('interstitial', 'fallback_ui_transition_90s', {});
        return true;
      }
      el = el.parentElement;
      depth++;
    }
    return false;
  }
  window.__UAD_CHECK_FALLBACK_TRANSITION__ = checkFallbackTransitionInteraction;
  window.__UAD_SET_LAST_AD_TS__ = function (ts) { lastAnyAdActivityTs = ts; };

  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('click', function (e) {
      try { if (e && e.target) checkFallbackTransitionInteraction(e.target); } catch (err) {}
    }, true);
  }

  if (typeof window.addEventListener === 'function') {
    window.addEventListener('DOMContentLoaded', installUnityYGFallbacks);
    window.addEventListener('load', installUnityYGFallbacks);
  }

  /* =====================================================================
   * UNIVERSAL GAMEPUSH / GP-UNITY AD INTERCEPTOR (gs.eponesh.com / gp-bundle)
   * يحوّل جميع استدعاءات GamePush (showFullscreen / showRewardedVideo / showPreloader / showSticky / closeSticky)
   * مباشرة إلى AdMob + Yandex Native Plugins في كوردوفا، ويضمن تفعيل onGPInit حتى بدون إنترنت!
   * ===================================================================== */
  (function installGamePushBridge() {
    var w = window;
    var gpListeners = {};
    function gpEmit(ev, arg) {
      var list = gpListeners[ev];
      if (!list) return;
      for (var i = 0; i < list.length; i++) {
        try { list[i](arg); } catch (e) {}
      }
    }
    function gpOn(ev, fn) {
      if (typeof fn !== "function") return;
      if (!gpListeners[ev]) gpListeners[ev] = [];
      gpListeners[ev].push(fn);
    }

    function patchGPAds(gp) {
      if (!gp || !gp.ads || gp.ads.__UAD_PATCHED__) return;
      gp.ads.__UAD_PATCHED__ = true;
      var origOn = typeof gp.ads.on === "function" ? gp.ads.on.bind(gp.ads) : null;
      gp.ads.on = function(ev, fn) {
        gpOn("ads:" + ev, fn);
        if (origOn) { try { origOn(ev, fn); } catch (e) {} }
      };
      try {
        Object.defineProperty(gp.ads, "isAdblockEnabled", { get: function() { return false; }, configurable: true });
        Object.defineProperty(gp.ads, "isFullscreenAvailable", { get: function() { return true; }, configurable: true });
        Object.defineProperty(gp.ads, "isRewardedAvailable", { get: function() { return true; }, configurable: true });
        Object.defineProperty(gp.ads, "isPreloaderAvailable", { get: function() { return true; }, configurable: true });
        Object.defineProperty(gp.ads, "isStickyAvailable", { get: function() { return true; }, configurable: true });
      } catch (e) {}

      gp.ads.showFullscreen = function() {
        return new Promise(function(resolve) {
          gpEmit("ads:start");
          gpEmit("ads:fullscreen:start");
          fireAdManager("interstitial", "gp_fullscreen", {
            onOpen: function() {},
            onClose: function(wasShown) {
              gpEmit("ads:fullscreen:close", !!wasShown);
              gpEmit("ads:close", !!wasShown);
              resolve(!!wasShown);
            },
            onError: function() {
              gpEmit("ads:fullscreen:close", false);
              gpEmit("ads:close", false);
              resolve(false);
            }
          });
        });
      };

      gp.ads.showPreloader = function() {
        return new Promise(function(resolve) {
          gpEmit("ads:start");
          gpEmit("ads:preloader:start");
          if (typeof w.UAD_showAppOpen === "function") {
            w.UAD_showAppOpen(function(ok) {
              gpEmit("ads:preloader:close", !!ok);
              gpEmit("ads:close", !!ok);
              resolve(!!ok);
            });
          } else {
            gpEmit("ads:preloader:close", true);
            gpEmit("ads:close", true);
            resolve(true);
          }
        });
      };

      gp.ads.showRewardedVideo = function() {
        return new Promise(function(resolve) {
          gpEmit("ads:start");
          gpEmit("ads:rewarded:start");
          fireAdManager("rewarded", "gp_rewarded", {
            onOpen: function() {},
            onRewarded: function() { gpEmit("ads:rewarded:reward"); },
            onClose: function() {
              gpEmit("ads:rewarded:close", true);
              gpEmit("ads:close", true);
              resolve(true);
            },
            onError: function() {
              gpEmit("ads:rewarded:close", false);
              gpEmit("ads:close", false);
              resolve(false);
            }
          });
        });
      };

      gp.ads.showSticky = function() {
        if (typeof w.UAD_showBanner === "function") w.UAD_showBanner();
        gpEmit("ads:sticky:start");
        gpEmit("ads:sticky:render");
        return Promise.resolve(true);
      };
      gp.ads.closeSticky = function() {
        if (typeof w.UAD_hideBanner === "function") w.UAD_hideBanner();
        gpEmit("ads:sticky:close");
        return Promise.resolve(true);
      };
      gp.ads.refreshSticky = function() {
        if (typeof w.UAD_showBanner === "function") w.UAD_showBanner();
        gpEmit("ads:sticky:refresh");
        return Promise.resolve(true);
      };
      var _origGpStart = typeof gp.gameplayStart === "function" ? gp.gameplayStart.bind(gp) : null;
      gp.gameplayStart = function() {
        w.__ysdk_gameplay_active = true;
        w.__ysdk_gameplay_start_ts = Date.now();
        if (_origGpStart) { try { _origGpStart(); } catch (e) {} }
      };
      var _origGpStop = typeof gp.gameplayStop === "function" ? gp.gameplayStop.bind(gp) : null;
      gp.gameplayStop = function() {
        var elapsed = w.__ysdk_gameplay_active && w.__ysdk_gameplay_start_ts
          ? (Date.now() - w.__ysdk_gameplay_start_ts)
          : 0;
        w.__ysdk_gameplay_active = false;
        if (_origGpStop) { try { _origGpStop(); } catch (e) {} }
        if (elapsed >= 8000 && !shimAdInFlight && !(typeof w.__UAD_IS_IN_FLIGHT === "function" && w.__UAD_IS_IN_FLIGHT())) {
          console.log("[GamePushBridge] gp.gameplayStop() after " + Math.round(elapsed / 1000) + "s -> triggering interstitial");
          /* disabled synthetic interstitial: game-call-only */ // fireAdManager("interstitial", "gp_gameplay_stop", {});
        }
      };
    }

    function createOfflineGPStub() {
      var noopPromise = function(v) { return function() { return Promise.resolve(v); }; };
      var stubSection = function() {
        return new Proxy({ on: function() {}, ready: Promise.resolve() }, {
          get: function(t, p) {
            if (p in t) return t[p];
            if (p === "fields" || p === "list" || p === "items") return [];
            return noopPromise(true);
          }
        });
      };
      var gp = {
        on: function(ev, fn) { gpOn("gp:" + ev, fn); },
        gameStart: function() { if (typeof w.UAD_showBanner === "function") w.UAD_showBanner(); },
        gameplayStart: function() {},
        gameplayStop: function() {},
        ads: { on: function(ev, fn) { gpOn("ads:" + ev, fn); } },
        player: stubSection(),
        leaderboard: stubSection(),
        achievements: stubSection(),
        gamesCollections: stubSection(),
        fullscreen: stubSection(),
        socials: stubSection(),
        documents: stubSection(),
        channels: stubSection(),
        analytics: stubSection(),
        payments: stubSection(),
        platform: { type: "YANDEX", hasIntegratedAuth: false, isExternalLinksAllowed: false },
        language: "en",
        isMobile: true
      };
      patchGPAds(gp);
      return gp;
    }

    var _userOnGPInit = null;
    var _gpInitCalled = false;
    function wrapOnGPInit(fn) {
      if (typeof fn !== "function" || fn.__UAD_WRAPPED__) return fn;
      var wrapped = function(gp) {
        _gpInitCalled = true;
        try { patchGPAds(gp || createOfflineGPStub()); } catch (e) {}
        return fn.call(this, gp || createOfflineGPStub());
      };
      wrapped.__UAD_WRAPPED__ = true;
      return wrapped;
    }
    try {
      if (typeof w.onGPInit === "function") _userOnGPInit = wrapOnGPInit(w.onGPInit);
      Object.defineProperty(w, "onGPInit", {
        configurable: true,
        get: function() { return _userOnGPInit; },
        set: function(fn) { _userOnGPInit = wrapOnGPInit(fn); }
      });
    } catch (e) {}

    setTimeout(function() {
      if (!_gpInitCalled && typeof _userOnGPInit === "function") {
        _userOnGPInit(createOfflineGPStub());
      }
    }, 2500);
  })();

})();

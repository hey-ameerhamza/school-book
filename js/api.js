(function () {
  var sessionKey = "sb_gemini_key_session";
  var persistentKey = "sb_gemini_key";

  function getKey() {
    var sessionValue = "";
    var persistentValue = "";
    try {
      sessionValue = sessionStorage.getItem(sessionKey) || "";
    } catch (error) {
      sessionValue = "";
    }
    try {
      persistentValue = localStorage.getItem(persistentKey) || "";
    } catch (error) {
      persistentValue = "";
    }
    return sessionValue || persistentValue;
  }

  function saveKey(value, remember) {
    clearKey();
    try {
      (remember ? localStorage : sessionStorage).setItem(remember ? persistentKey : sessionKey, value);
    } catch (error) {
      throw new Error("Browser storage is unavailable. Check your browser's privacy settings.");
    }
  }

  function clearKey() {
    var sessionCleared = false;
    var persistentCleared = false;
    try {
      sessionStorage.removeItem(sessionKey);
      sessionCleared = true;
    } catch (error) {}
    try {
      localStorage.removeItem(persistentKey);
      persistentCleared = true;
    } catch (error) {}
    if (!sessionCleared || !persistentCleared) {
      throw new Error("Could not clear the saved API key from browser storage.");
    }
  }

  function isRemembered() {
    try {
      return Boolean(localStorage.getItem(persistentKey));
    } catch (error) {
      return false;
    }
  }

  function request(url, options, keyOverride) {
    var config = options || {};
    var headers = new Headers(config.headers || {});
    var key = typeof keyOverride === "string" ? keyOverride : getKey();
    if (key) headers.set("X-Gemini-Api-Key", key);
    return fetch(url, Object.assign({}, config, {
      headers: headers,
      cache: "no-store"
    }));
  }

  window.SBApi = {
    request: request,
    getKey: getKey,
    saveKey: saveKey,
    clearKey: clearKey,
    isRemembered: isRemembered
  };
})();

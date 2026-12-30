import { CLOSE_DOWNLOADED_PROFILE_TABS_PYTHON } from 'src/engine/core-modules/computer/drivers/utils/close-downloaded-profile-tabs.util';

// Python run inside the computer sandbox. It drives the Naukri tab over the
// Chrome debugging port (the same port the computer tool uses) and prints one
// `ARX_RESULT:{json}` line. Listing bodies are written to a sandbox file, never
// printed: exec stdout is capped at 8 KB and a 160-row Resdex page is ~800 KB.
//
// Modes (JSON args, base64 encoded, in argv[1]):
//   open_profile { profileUrl }
//     Opens a paid or free profile in the selected recruiter desktop for the agent.
//   set_page_size  { portal, size, tabUrlContains?, openUrl?, reload? }
//     Opens the page-size dropdown with real mouse events and picks `size`,
//     then checks the listing reloaded at that size. `openUrl` is opened when
//     no tab matches; `reload` starts from a freshly loaded page. Resdex falls back to
//     `resPerPage=<size>` in the URL when the dropdown is not found.
//   capture_resdex_page  { pageNo, size, tabUrlContains?, outPath }
//     Loads the Resdex search at `pageNo` / `size` and saves the listing
//     response (`tuples`, `totalResumes`, …) to `outPath`.
//   run_resdex_search  { search, openUrl }
//     Opens the Resdex advanced form, fills it from the typed search (Boolean
//     keywords and designation, experience, locations, salary, active in,
//     companies, notice period), presses Search and reports the new search's
//     url, sid, sidGroupId and totalResumes. Reads no rows.
//   download_hiring_page  { pageNo, tabUrlContains?, outPath, downloadDir }
//     On the Hiring applies list: goes to `pageNo`, ticks select-all, clicks
//     Download Excel, waits for the file in `downloadDir` and saves its rows
//     (header -> cell, plus the row's hiring.naukri.com link) to `outPath`.
//
// Every click is Input.dispatchMouseEvent at an element's centre, which the
// page sees as isTrusted: true. Never element.click() or dispatchEvent.
export const NAUKRI_SANDBOX_BROWSER_SCRIPT = String.raw`
import base64, json, random, re, subprocess, sys, time, urllib.parse, urllib.request
${CLOSE_DOWNLOADED_PROFILE_TABS_PYTHON}
def out(payload):
    print("ARX_RESULT:" + json.dumps(payload))
    sys.exit(0)

try:
    import websocket
except ImportError:
    out({"ok": False, "error": "WEBSOCKET_MISSING"})

args = json.loads(base64.b64decode(sys.argv[1]).decode("utf-8"))
mode = args.get("mode")
portal = args.get("portal", "resdex")
size = int(args.get("size", 160))
url_filter = args.get("tabUrlContains") or ""

HOSTS = {"resdex": "resdex.naukri.com", "hiring": "hiring.naukri.com"}
RESDEX_LISTING = "recruiter-js-profile-listing-services/v0"
HIRING_LISTING = "/applications"

try:
    targets = json.load(urllib.request.urlopen("http://127.0.0.1:9222/json/list", timeout=5))
except Exception as error:
    out({"ok": False, "error": "CDP_UNAVAILABLE", "detail": str(error)[:200]})

# The agent takes over the tab after the credit-controlled open.
if mode == "open_profile":
    profile_url = args.get("profileUrl", "")
    profile = urllib.parse.urlsplit(profile_url)
    if (profile.scheme != "https" or profile.netloc not in (*HOSTS.values(), "rms.naukri.com")
            or (profile.hostname == HOSTS["resdex"] and profile.path != "/v3/preview")
            or profile.path in ("", "/")):
        out({"ok": False, "error": "INVALID_PROFILE_LINK"})
    def activate_profile(target_id):
        urllib.request.urlopen("http://127.0.0.1:9222/json/activate/" + target_id, timeout=5).close()
        windows = subprocess.run(["xdotool", "search", "--onlyvisible", "--class", "chrome"],
                                 capture_output=True, text=True, timeout=5).stdout.splitlines()
        if windows:
            subprocess.run(["xdotool", "windowactivate", windows[-1]], capture_output=True, timeout=5)

    opened = None
    try:
        existing = next((target for target in targets if target.get("type") == "page" and target.get("url") == profile_url), None)
        if existing:
            activate_profile(existing["id"])
            out({"ok": True})
        # A person does not open five profiles in two minutes with identical
        # gaps; pace the tab opens so the load events are not evenly spaced.
        time.sleep(1.2 + random.random() * 2.3)
        request = urllib.request.Request(
            "http://127.0.0.1:9222/json/new?" + urllib.parse.quote(profile_url, safe=""), method="PUT")
        opened = json.load(urllib.request.urlopen(request, timeout=5))
        close_downloaded_profile_tabs(9222)
        deadline = time.monotonic() + 10
        stable = False
        while time.monotonic() < deadline:
            time.sleep(0.5)
            pages = json.load(urllib.request.urlopen("http://127.0.0.1:9222/json/list", timeout=5))
            target = next((page for page in pages if page.get("id") == opened["id"]), None)
            if target:
                current = urllib.parse.urlsplit(target.get("url", ""))
                if current.hostname == "www.naukri.com" or "login" in current.path.lower():
                    out({"ok": False, "error": "LOGIN_REQUIRED"})
                if "errcode=linkUnavailable" in current.query:
                    out({"ok": False, "error": "LINK_EXPIRED"})
                matches = current.hostname == profile.hostname and current.path == profile.path and bool(target.get("title"))
                if stable and matches:
                    activate_profile(opened["id"])
                    out({"ok": True})
                stable = matches
        # The navigation was accepted. An uncertain result may have spent a view.
        activate_profile(opened["id"])
        out({"ok": True})
    except Exception:
        if opened:
            out({"ok": True})
        out({"ok": False, "error": "PROFILE_OPEN_FAILED"})

host = HOSTS.get(portal, HOSTS["resdex"])
host_tabs = [
    target for target in targets
    if target.get("type") == "page"
    and host in target.get("url", "")
]
tabs = [target for target in host_tabs if url_filter in target.get("url", "")]
# Setting 160 a page reruns the search under a new sid, so the sid the caller
# holds may be gone. With one search open there is no doubt which one it meant.
if not tabs and portal == "resdex" and args.get("allowOnlySearch"):
    open_searches = [target for target in host_tabs if "/v3/search" in target.get("url", "")]
    groups = set(
        dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(target.get("url", "")).query)).get("sidGroupId", "")
        for target in open_searches
    )
    if len(groups) == 1:
        tabs = open_searches
if portal == "resdex":
    search_tabs = [tab for tab in tabs if "/v3/search" in tab.get("url", "")]
    tabs = search_tabs or tabs
# The tab was closed or reused: open the search again from its saved address
open_url = args.get("openUrl") or ""
if not tabs and urllib.parse.urlsplit(open_url).scheme == "https" and urllib.parse.urlsplit(open_url).hostname == host:
    try:
        version = json.load(urllib.request.urlopen("http://127.0.0.1:9222/json/version", timeout=5))
        opener = websocket.create_connection(version["webSocketDebuggerUrl"], timeout=30, suppress_origin=True)
        opener.send(json.dumps({"id": 1, "method": "Target.createTarget", "params": {"url": open_url}}))
        opened_id = None
        while opened_id is None:
            message = json.loads(opener.recv())
            if message.get("id") == 1:
                opened_id = message.get("result", {}).get("targetId") or ""
        opener.close()
        time.sleep(8.0)
        listed = json.load(urllib.request.urlopen("http://127.0.0.1:9222/json/list", timeout=5))
        tabs = [target for target in listed if target.get("id") == opened_id]
    except Exception:
        tabs = []
if not tabs:
    out({"ok": False, "error": "NO_TAB", "detail": "No " + host + " tab is open" + (" matching " + url_filter if url_filter else "") + ". Open tabs: " + (" | ".join(target.get("url", "")[:140] for target in host_tabs[:5]) or "none")})

# /json/list lists the most recently used tab first
tab = tabs[0]
other_tab_urls = [other.get("url", "")[:160] for other in tabs[1:]]


class Cdp:
    def __init__(self, ws_url):
        self.ws = websocket.create_connection(ws_url, timeout=60, suppress_origin=True)
        self.next_id = 0
        self.events = []

    def send(self, method, params=None):
        self.next_id += 1
        message_id = self.next_id
        self.ws.send(json.dumps({"id": message_id, "method": method, "params": params or {}}))
        while True:
            message = json.loads(self.ws.recv())
            if message.get("id") == message_id:
                if "error" in message:
                    raise RuntimeError(method + ": " + json.dumps(message["error"])[:300])
                return message.get("result", {})
            if "method" in message:
                self.events.append(message)

    def next_event(self, deadline):
        if self.events:
            return self.events.pop(0)
        self.ws.settimeout(max(0.1, deadline - time.time()))
        try:
            return json.loads(self.ws.recv())
        except websocket.WebSocketTimeoutException:
            return None

    def evaluate(self, expression):
        result = self.send("Runtime.evaluate", {"expression": expression, "returnByValue": True, "awaitPromise": True})
        return result.get("result", {}).get("value")

    def click(self, x, y):
        for event_type in ("mouseMoved", "mousePressed", "mouseReleased"):
            self.send("Input.dispatchMouseEvent", {"type": event_type, "x": x, "y": y, "button": "left", "clickCount": 1})
        # A person does not click twice in the same few hundred milliseconds
        time.sleep(0.3 + random.random() * 0.5)

    def key(self, name):
        codes = {"ArrowDown": 40, "ArrowUp": 38, "Enter": 13}
        for event_type in ("keyDown", "keyUp"):
            self.send("Input.dispatchKeyEvent", {"type": event_type, "key": name, "code": name, "windowsVirtualKeyCode": codes.get(name, 0)})
        time.sleep(0.15)

    def select_all(self):
        for event_type in ("keyDown", "keyUp"):
            self.send("Input.dispatchKeyEvent", {"type": event_type, "key": "a", "code": "KeyA", "windowsVirtualKeyCode": 65, "modifiers": 2})
        time.sleep(0.1)

    def insert_text(self, text):
        # Input.insertText fires a trusted input event, unlike a script-set value
        self.send("Input.insertText", {"text": text})
        time.sleep(0.15)


def wait_for_listing(cdp, marker, timeout_seconds, accept=None, stop=None):
    # The listing XHR for the page. Other scripts running in the same tab call
    # the same endpoint, so accept() filters to the response this action caused.
    # stop() is asked about once a second and ends the wait early
    deadline = time.time() + timeout_seconds
    pending = {}
    next_check = time.time() + 1
    while time.time() < deadline:
        if stop is not None and time.time() >= next_check:
            if stop():
                break
            next_check = time.time() + 1
        event = cdp.next_event(deadline if stop is None else min(deadline, next_check))
        if event is None:
            continue
        method = event.get("method")
        params = event.get("params", {})
        if method == "Network.responseReceived":
            response_url = params.get("response", {}).get("url", "")
            if marker in response_url:
                pending[params.get("requestId")] = response_url
        elif method == "Network.loadingFinished" and params.get("requestId") in pending:
            body = cdp.send("Network.getResponseBody", {"requestId": params["requestId"]})
            text = body.get("body", "")
            if body.get("base64Encoded"):
                text = base64.b64decode(text).decode("utf-8", "replace")
            try:
                parsed = json.loads(text)
            except ValueError:
                continue
            if isinstance(parsed, dict) and ("tuples" in parsed or "applications" in parsed):
                if accept is not None and not accept(parsed):
                    continue
                return text, parsed
    return None, None


FIND_CONTROL_JS = r"""
(() => {
  const visible = (element) => { const r = element.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const sizeText = /^(20|25|40|50|60|80|100|120|150|160|200)$/;
  // Hiring: .show-count-selected. Resdex: the listbox trigger beside the "Show" label
  let control = document.querySelector('.show-count-selected');
  if (!control || !visible(control)) {
    const label = [...document.querySelectorAll('span, label, div')].find((element) => visible(element) && element.children.length === 0 && (element.innerText || '').trim() === 'Show');
    control = label ? label.parentElement.querySelector('[aria-haspopup="listbox"]') : null;
  }
  if (!control || !visible(control)) {
    // Resdex: the element whose own text is a page size, under a "Show" label
    control = [...document.querySelectorAll('body *')]
      .filter((element) => visible(element) && element.children.length <= 2 && sizeText.test((element.innerText || '').trim()))
      .find((element) => {
        let parent = element.parentElement;
        for (let depth = 0; depth < 4 && parent; depth += 1, parent = parent.parentElement) {
          if (/^\s*Show\b/i.test(parent.innerText || '')) return true;
        }
        return false;
      }) || null;
  }
  if (!control) return JSON.stringify({ found: false });
  control.scrollIntoView({ block: 'center' });
  const r = control.getBoundingClientRect();
  return JSON.stringify({ found: true, current: (control.innerText || '').trim(), x: r.left + r.width / 2, y: r.top + r.height / 2 });
})()
"""

MARK_OPTIONS_JS = r"""
((size) => {
  // Remember what already reads the size, so the option that appears when the
  // dropdown opens can be told apart from a count elsewhere on the page
  const visible = (element) => { const r = element.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  document.querySelectorAll('[data-arx-before]').forEach((element) => element.removeAttribute('data-arx-before'));
  [...document.querySelectorAll('body *')]
    .filter((element) => visible(element) && (element.innerText || '').trim() === String(size))
    .forEach((element) => element.setAttribute('data-arx-before', '1'));
  return true;
})
"""

FIND_OPTION_JS = r"""
((size) => {
  const target = String(size);
  const visible = (element) => { const r = element.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const area = (element) => { const r = element.getBoundingClientRect(); return r.width * r.height; };
  // A native select: report it so the caller picks the option with trusted
  // key presses (a value set from script is isTrusted: false)
  const select = [...document.querySelectorAll('select')].find((element) =>
    visible(element) && [...element.options].some((option) => option.value === target || option.text.trim() === target));
  if (select) {
    const index = [...select.options].findIndex((item) => item.value === target || item.text.trim() === target);
    select.scrollIntoView({ block: 'center' });
    const box = select.getBoundingClientRect();
    return JSON.stringify({ found: true, kind: 'select', delta: index - select.selectedIndex, x: box.left + box.width / 2, y: box.top + box.height / 2 });
  }
  // Resdex renders the open list as li[role=option] with the size in its title
  const listOption = [...document.querySelectorAll('[role="option"]')].find((element) => visible(element) && (element.getAttribute('title') === target || (element.innerText || '').trim() === target));
  if (listOption) {
    listOption.scrollIntoView({ block: 'nearest' });
    const box = listOption.getBoundingClientRect();
    return JSON.stringify({ found: true, kind: 'click', tag: 'option', cls: '', x: box.left + box.width / 2, y: box.top + box.height / 2 });
  }
  const fresh = [...document.querySelectorAll('body *')]
    .filter((element) => visible(element) && !element.hasAttribute('data-arx-before') && (element.innerText || '').trim() === target)
    .sort((left, right) => area(left) - area(right));
  if (!fresh.length) return JSON.stringify({ found: false });
  const option = fresh[0];
  option.scrollIntoView({ block: 'nearest' });
  const r = option.getBoundingClientRect();
  return JSON.stringify({ found: true, kind: 'click', tag: option.tagName, cls: String(option.className || '').slice(0, 60), x: r.left + r.width / 2, y: r.top + r.height / 2 });
})
"""


def logged_out(url):
    # Naukri sends an expired session to the recruiter login (msg=TO is a timeout)
    return "/recruit/login" in url or "login.naukri.com" in url or "/login/change" in url


def url_with(url, **params):
    parts = urllib.parse.urlsplit(url)
    query = dict(urllib.parse.parse_qsl(parts.query, keep_blank_values=True))
    for key, value in params.items():
        query[key] = str(value)
    return urllib.parse.urlunsplit(parts._replace(query=urllib.parse.urlencode(query)))


def rows_of(parsed):
    rows = parsed.get("tuples")
    return rows if isinstance(rows, list) else (parsed.get("applications") or [])


def sid_of(url):
    return dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(url).query)).get("sid", "")


def summary_of(parsed, url):
    query = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(url).query))
    rows = parsed.get("tuples")
    if rows is None:
        rows = parsed.get("applications") or []
    return {
        "count": len(rows),
        "totalResumes": parsed.get("totalResumes", parsed.get("totalCount")),
        "sid": str(parsed.get("sid") or query.get("sid") or ""),
        "sidGroupId": query.get("sidGroupId", ""),
    }


cdp = Cdp(tab["webSocketDebuggerUrl"])
cdp.send("Network.enable", {"maxResourceBufferSize": 50000000, "maxTotalBufferSize": 200000000})
cdp.send("Page.enable")
# Mouse events only reach the front tab; a background tab ignores the clicks
cdp.send("Page.bringToFront")
marker = RESDEX_LISTING if portal == "resdex" else HIRING_LISTING
tab_url = tab.get("url", "")
steps = []
if logged_out(tab_url):
    out({"ok": False, "error": "NAUKRI_LOGGED_OUT", "detail": "The Naukri tab is on the login page", "url": tab_url[:300]})

if mode == "set_page_size":
    # A stuck page (half-loaded list, open menu, dead button) starts over
    if args.get("reload"):
        cdp.send("Page.reload", {"ignoreCache": False})
        wait_for_listing(cdp, marker, 30)
        time.sleep(3.0)
        cdp.events.clear()
        tab_url = cdp.evaluate("location.href") or tab_url
        if logged_out(tab_url):
            out({"ok": False, "error": "NAUKRI_LOGGED_OUT", "detail": "Naukri redirected to the login page (session expired)", "url": tab_url[:300]})
    control = json.loads(cdp.evaluate(FIND_CONTROL_JS) or "{}")
    before = control.get("current") if control.get("found") else None
    if before == str(size):
        out({"ok": True, "before": before, "after": before, "method": "already", "url": tab_url, "otherTabs": other_tab_urls})

    method = None
    listing = None
    steps.append("control:" + ("found " + str(before) if control.get("found") else "missing"))
    if control.get("found"):
        cdp.evaluate(MARK_OPTIONS_JS + "(" + str(size) + ")")
        cdp.click(control["x"], control["y"])
        option = {}
        for attempt in range(4):
            time.sleep(0.8)
            option = json.loads(cdp.evaluate(FIND_OPTION_JS + "(" + str(size) + ")") or "{}")
            if option.get("found"):
                break
        steps.append("option:" + (option.get("kind", "") + " " + option.get("tag", "") + " " + option.get("cls", "") if option.get("found") else "missing"))
        if option.get("found"):
            if option.get("kind") == "click":
                cdp.click(option["x"], option["y"])
            elif option.get("kind") == "select":
                # Focus the select with a click, then move with arrow keys
                cdp.click(option["x"], option["y"])
                key = "ArrowDown" if option.get("delta", 0) > 0 else "ArrowUp"
                for _ in range(abs(int(option.get("delta", 0)))):
                    cdp.key(key)
                cdp.key("Enter")
            method = "dropdown"
            # Resdex reruns the search at the new size under a new sid
            old_sid = sid_of(tab_url)
            _, listing = wait_for_listing(cdp, marker, 30, lambda parsed: len(rows_of(parsed)) > 40 or (old_sid != "" and str(parsed.get("sid") or "") not in ("", old_sid)))
            steps.append("dropdown listing:" + ("yes" if listing is not None else "no"))

    if listing is None and portal == "resdex":
        cdp.send("Page.navigate", {"url": url_with(tab_url, resPerPage=size, pageNo=1)})
        method = "url"
        _, listing = wait_for_listing(cdp, marker, 45)
        steps.append("url listing:" + ("yes" if listing is not None else "no"))

    time.sleep(1.0)
    after_control = json.loads(cdp.evaluate(FIND_CONTROL_JS) or "{}")
    after = after_control.get("current") if after_control.get("found") else None
    current_url = cdp.evaluate("location.href") or tab_url
    if logged_out(current_url):
        out({"ok": False, "error": "NAUKRI_LOGGED_OUT", "detail": "Naukri redirected to the login page (session expired)", "url": current_url[:300], "steps": steps})
    if after is None and "resPerPage=" + str(size) in current_url:
        after = str(size)
    listing_summary = summary_of(listing, current_url) if listing is not None else None
    total = (listing_summary or {}).get("totalResumes") or 0
    count = (listing_summary or {}).get("count") or 0
    # The size took when the control says so, or the listing came back bigger
    # than the old default
    took = after == str(size) or count > 40 or (total and count >= min(int(total), size))
    out({
        "ok": bool(took),
        "error": None if took else "PAGE_SIZE_NOT_SET",
        "before": before,
        "after": after,
        "method": method,
        "listing": listing_summary,
        "url": current_url,
        "otherTabs": other_tab_urls,
        "steps": steps,
    })

if mode == "capture_resdex_page":
    page_number = int(args.get("pageNo", 1))
    # Paging works by pageNo on the sid the size change created; the URL's
    # resPerPage alone does not change the size of an existing sid
    target_url = url_with(tab_url, pageNo=page_number)
    target_sid = sid_of(target_url)
    if page_number == int(dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(tab_url).query)).get("pageNo", "0") or 0):
        cdp.send("Page.reload", {"ignoreCache": False})
    else:
        cdp.send("Page.navigate", {"url": target_url})
    text, parsed = wait_for_listing(cdp, RESDEX_LISTING, 60, lambda parsed: target_sid == "" or str(parsed.get("sid") or "") in ("", target_sid))
    if parsed is None:
        current_url = cdp.evaluate("location.href") or target_url
        if logged_out(current_url):
            out({"ok": False, "error": "NAUKRI_LOGGED_OUT", "detail": "Naukri redirected to the login page (session expired)", "url": current_url[:300]})
        out({"ok": False, "error": "NO_LISTING_RESPONSE", "url": target_url})
    with open(args["outPath"], "w", encoding="utf-8") as handle:
        handle.write(text)
    result = summary_of(parsed, target_url)
    result.update({"ok": True, "pageNo": page_number, "url": target_url, "bytes": len(text), "otherTabs": other_tab_urls})
    out(result)

# run_resdex_search: fills the advanced search form from the typed spec and
# presses Search, the way the sourcing skill describes doing it by hand. Text
# inputs are focused and typed with trusted key events (Input.insertText), so
# the page sees isTrusted:true; checkboxes, options and the Search button get
# trusted clicks at their centres.
FOCUS_JS = r"""
((selector) => {
  const element = document.querySelector(selector);
  if (!element) return JSON.stringify({ ok: false });
  element.scrollIntoView({ block: 'center' });
  element.focus();
  return JSON.stringify({ ok: true, value: element.value });
})
"""

# The centre of what to click for a selector: the element, or for a hidden
# checkbox its label or parent. With text, the visible match whose own text is it.
BOX_JS = r"""
((selector, text) => {
  const visible = (element) => { if (!element) return false; const r = element.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  let element = null;
  const matches = [...document.querySelectorAll(selector)];
  if (text) {
    element = matches
      .filter((item) => visible(item) && (item.innerText || '').trim().toLowerCase() === text.toLowerCase())
      .sort((left, right) => left.children.length - right.children.length)[0] || null;
  } else {
    element = matches[0] || null;
  }
  if (!element) return JSON.stringify({ found: false });
  const checked = typeof element.checked === 'boolean' ? element.checked : null;
  let target = element;
  if (!visible(target) && element.id) target = document.querySelector('label[for="' + element.id + '"]');
  if (!visible(target)) target = element.parentElement;
  if (!visible(target)) return JSON.stringify({ found: true, visible: false, checked });
  target.scrollIntoView({ block: 'center' });
  const r = target.getBoundingClientRect();
  return JSON.stringify({ found: true, visible: true, checked, x: r.left + r.width / 2, y: r.top + r.height / 2 });
})
"""

OPTIONS_JS = r"""
(() => {
  const visible = (element) => { const r = element.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  return JSON.stringify([...document.querySelectorAll('[role="listbox"] [role="option"], [role="listbox"] li')]
    .filter(visible)
    .slice(0, 15)
    .map((option) => {
      const r = option.getBoundingClientRect();
      return { text: ((option.innerText || option.getAttribute('title') || '').split('\n')[0] || '').trim(), x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }));
})()
"""

VALUE_JS = r"""
((selector) => { const element = document.querySelector(selector); return element ? element.value : null; })
"""

FORM_READY_JS = r"""
(() => !!(document.querySelector('input[name="minExp"]') || document.querySelector('button.adv-search-but')))()
"""

SECTION_JS = r"""
((title) => {
  const heading = [...document.querySelectorAll('h2.naukri-collapser-heading')].find((item) => (item.innerText || '').toLowerCase().includes(title.toLowerCase()));
  if (!heading) return JSON.stringify({ found: false });
  heading.scrollIntoView({ block: 'center' });
  const r = heading.getBoundingClientRect();
  return JSON.stringify({ found: true, open: heading.closest('[aria-expanded]')?.getAttribute('aria-expanded') === 'true', x: r.left + r.width / 2, y: r.top + r.height / 2 });
})
"""

ACTIVE_IN_OPEN_JS = r"""
(() => { const button = document.querySelector('.active-in-wrap [role=button]'); if (!button) return false; button.scrollIntoView({ block: 'center' }); button.focus(); return true; })()
"""

ACTIVE_IN_PICK_JS = r"""
((value) => {
  const options = [...document.querySelectorAll('[role=option]')];
  const option = options.find((item) => (item.getAttribute('title') || (item.innerText || '').trim()) === value);
  if (!option) return JSON.stringify({ ok: false, options: options.map((item) => item.getAttribute('title') || (item.innerText || '').trim()).filter(Boolean).slice(0, 12) });
  option.scrollIntoView({ block: 'nearest' });
  const r = option.getBoundingClientRect();
  return JSON.stringify({ ok: true, x: r.left + r.width / 2, y: r.top + r.height / 2 });
})
"""

ACTIVE_IN_READ_JS = r"""
(() => { const wrap = document.querySelector('.active-in-wrap'); return wrap ? (wrap.innerText || '').trim() : null; })()
"""

PAGE_ERRORS_JS = r"""
(() => {
  const visible = (element) => { const r = element.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  return [...document.querySelectorAll('[class*="error" i], [class*="Error"]')]
    .filter((element) => visible(element) && (element.innerText || '').trim())
    .map((element) => (element.innerText || '').trim().slice(0, 160))
    .slice(0, 4);
})()
"""

# Naukri's reason for refusing a search: an alert that closes itself within
# seconds, found by its "Close error alert" button
ERROR_ALERT_JS = r"""
(() => {
  const label = /close error alert/i;
  const visible = (element) => { const r = element.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const close = [...document.querySelectorAll('button, [role=button]')]
    .find((item) => visible(item) && label.test((item.getAttribute('aria-label') || '') + ' ' + (item.innerText || '')));
  const icon = close ? (close.innerText || '').trim() : '';
  let element = close ? close.parentElement : null;
  for (let depth = 0; depth < 4 && element; depth += 1, element = element.parentElement) {
    const text = (element.innerText || '').trim();
    if (text && text !== icon) return text.replace(label, '').trim().slice(0, 160);
  }
  return null;
})()
"""

COUNT_JS = r"""
(() => {
  const text = document.body ? document.body.innerText : '';
  const match = text.match(/AI found\s+([\d,]+)/i) || text.match(/([\d,]+)\s+profiles?\s+found/i);
  return match ? match[1].replace(/,/g, '') : null;
})()
"""


def fail(code, detail=None, **extra):
    payload = {"ok": False, "error": code, "steps": steps}
    if detail is not None:
        payload["detail"] = detail
    payload.update(extra)
    out(payload)


def js_call(function_js, *values):
    return cdp.evaluate(function_js + "(" + ",".join(json.dumps(value) for value in values) + ")")


def box(selector, text=""):
    return json.loads(js_call(BOX_JS, selector, text) or "{}")


def set_text(selector, value, code):
    result = json.loads(js_call(FOCUS_JS, selector) or "{}")
    if not result.get("ok"):
        fail(code, "No " + selector + " on the form")
    cdp.select_all()
    cdp.insert_text(value)
    time.sleep(0.3)
    steps.append(selector + "=" + str(value)[:60])


def set_checkbox(selector, wanted, code):
    found = box(selector)
    if not found.get("found") or not found.get("visible"):
        fail(code, "No " + selector + " on the form")
    if found.get("checked") is not wanted:
        cdp.click(found["x"], found["y"])
        time.sleep(0.6)
        found = box(selector)
        if found.get("checked") is not wanted:
            fail(code, selector + " did not change to " + str(wanted))
    steps.append(selector + ":" + str(wanted))


def pick_suggestion(selector, value, code, allow_free_text):
    result = json.loads(js_call(FOCUS_JS, selector) or "{}")
    if not result.get("ok"):
        fail(code, "No " + selector + " on the form")
    cdp.select_all()
    cdp.insert_text(value)
    options = []
    for _ in range(8):
        time.sleep(0.5)
        options = json.loads(cdp.evaluate(OPTIONS_JS) or "[]")
        if options:
            break
    wanted = value.strip().lower()
    match = next((option for option in options if option.get("text", "").strip().lower() == wanted), None)
    if match is not None:
        cdp.click(match["x"], match["y"])
    elif allow_free_text and not options:
        cdp.key("Enter")
    else:
        # Clear what was typed so the next search does not inherit it
        js_call(FOCUS_JS, selector)
        cdp.select_all()
        cdp.insert_text("")
        fail(code, value, offered=[option.get("text", "") for option in options])
    time.sleep(0.8)
    left = js_call(VALUE_JS, selector)
    if left:
        fail(code, value + " was not taken (the input still reads " + str(left)[:60] + ")", offered=[option.get("text", "") for option in options])
    steps.append(selector + "+" + value[:40])


def open_section(title):
    section = json.loads(js_call(SECTION_JS, title) or "{}")
    if not section.get("found"):
        fail("SECTION_MISSING", title)
    if not section.get("open"):
        cdp.click(section["x"], section["y"])
        time.sleep(0.8)
        if not json.loads(js_call(SECTION_JS, title) or "{}").get("open"):
            fail("SECTION_NOT_OPENED", title)
    steps.append("section:" + title)


def tab_ids():
    try:
        listed = json.load(urllib.request.urlopen("http://127.0.0.1:9222/json/list", timeout=5))
    except Exception:
        return {}
    return {target.get("id"): target.get("url", "") for target in listed if target.get("type") == "page"}


if mode == "run_resdex_search":
    search = args.get("search") or {}
    form_url = "https://resdex.naukri.com/v3"
    cdp.send("Page.navigate", {"url": form_url})
    ready = False
    for _ in range(40):
        time.sleep(0.75)
        current_url = cdp.evaluate("location.href") or ""
        if logged_out(current_url):
            fail("NAUKRI_LOGGED_OUT", "Naukri redirected to the login page (session expired)", url=current_url[:300])
        if cdp.evaluate(FORM_READY_JS):
            ready = True
            break
    if not ready:
        fail("FORM_NOT_LOADED", (cdp.evaluate("location.href") or "")[:200])
    time.sleep(1.0)

    if search.get("keywords"):
        set_checkbox("#booleanKeywordsSearch", True, "BOOLEAN_KEYWORDS_TOGGLE")
        time.sleep(0.5)
        set_text('input[name="boolKeywords"]', search["keywords"], "KEYWORDS_INPUT_MISSING")

    if search.get("minExperience") is not None:
        set_text('input[name="minExp"]', str(search["minExperience"]), "EXPERIENCE_INPUT_MISSING")
    if search.get("maxExperience") is not None:
        set_text('input[name="maxExp"]', str(search["maxExperience"]), "EXPERIENCE_INPUT_MISSING")

    for location in search.get("locations") or []:
        pick_suggestion('input[name="locations"]', location, "LOCATION_NOT_FOUND", False)
    if search.get("includeRelocating") is not None:
        set_checkbox("#prefLocCheckbox", bool(search["includeRelocating"]), "RELOCATE_TOGGLE")

    if search.get("minSalaryLacs") is not None:
        set_text('input[name="minCtc"]', str(search["minSalaryLacs"]), "SALARY_INPUT_MISSING")
    if search.get("maxSalaryLacs") is not None:
        set_text('input[name="maxCtc"]', str(search["maxSalaryLacs"]), "SALARY_INPUT_MISSING")
    if search.get("includeUndisclosedSalary") is not None:
        set_checkbox("#include-candidate-ctc", bool(search["includeUndisclosedSalary"]), "UNDISCLOSED_SALARY_TOGGLE")

    if search.get("activeIn"):
        if not cdp.evaluate(ACTIVE_IN_OPEN_JS):
            fail("ACTIVE_IN_MISSING")
        cdp.key("Enter")
        time.sleep(0.8)
        picked = json.loads(js_call(ACTIVE_IN_PICK_JS, search["activeIn"]) or "{}")
        if not picked.get("ok"):
            fail("ACTIVE_IN_OPTION_NOT_FOUND", search["activeIn"], offered=picked.get("options") or [])
        cdp.click(picked["x"], picked["y"])
        time.sleep(0.6)
        shown = cdp.evaluate(ACTIVE_IN_READ_JS) or ""
        if search["activeIn"].lower() not in shown.lower():
            fail("ACTIVE_IN_NOT_SET", "The dropdown reads " + shown[:60])
        steps.append("activeIn=" + search["activeIn"])

    if search.get("companies") or search.get("excludeCompanies") or search.get("designation") or search.get("noticePeriod"):
        open_section("Employment Details")

    for company in search.get("companies") or []:
        pick_suggestion('input[name="employeesInclude"]', company, "COMPANY_NOT_FOUND", True)

    if search.get("excludeCompanies"):
        exclude_selector = '.employment-details input[name*="xclude"], .employment-details input[placeholder*="xclude"]'
        if not box(exclude_selector).get("found"):
            toggle = box(".employment-details *", "Add Exclude Company")
            if not toggle.get("visible"):
                fail("EXCLUDE_COMPANY_TOGGLE_MISSING")
            cdp.click(toggle["x"], toggle["y"])
            time.sleep(0.8)
        if not box(exclude_selector).get("found"):
            fail("EXCLUDE_COMPANY_INPUT_MISSING")
        for company in search["excludeCompanies"]:
            pick_suggestion(exclude_selector, company, "EXCLUDE_COMPANY_NOT_FOUND", True)

    if search.get("designation"):
        set_checkbox("#booleanDesignationsSearch", True, "BOOLEAN_DESIGNATION_TOGGLE")
        time.sleep(0.5)
        set_text('input[name="designationBool"]', search["designation"], "DESIGNATION_INPUT_MISSING")

    if search.get("noticePeriod"):
        radio = box(".employment-details label, .employment-details span", search["noticePeriod"])
        if not radio.get("visible"):
            fail("NOTICE_PERIOD_OPTION_MISSING", search["noticePeriod"])
        cdp.click(radio["x"], radio["y"])
        steps.append("notice=" + search["noticePeriod"])

    form = {
        "keywords": js_call(VALUE_JS, 'input[name="boolKeywords"]'),
        "designation": js_call(VALUE_JS, 'input[name="designationBool"]'),
        "minExp": js_call(VALUE_JS, 'input[name="minExp"]'),
        "maxExp": js_call(VALUE_JS, 'input[name="maxExp"]'),
        "minCtc": js_call(VALUE_JS, 'input[name="minCtc"]'),
        "maxCtc": js_call(VALUE_JS, 'input[name="maxCtc"]'),
        "activeIn": cdp.evaluate(ACTIVE_IN_READ_JS),
    }
    for key, wanted in (("keywords", search.get("keywords")), ("designation", search.get("designation"))):
        if wanted and (form.get(key) or "").strip() != wanted.strip():
            fail("FIELD_NOT_KEPT", key + " reads " + str(form.get(key))[:120], form=form)

    button = box("button.adv-search-but")
    if not button.get("visible"):
        fail("NO_SEARCH_BUTTON", form=form)
    before_tabs = tab_ids()
    cdp.events.clear()
    cdp.click(button["x"], button["y"])
    refusals = []

    def naukri_refused():
        # next_event leaves a short timeout on the socket
        cdp.ws.settimeout(60)
        try:
            text = cdp.evaluate(ERROR_ALERT_JS)
        except RuntimeError:
            # The page is moving on to the results
            return False
        if text:
            refusals.append(text)
        return bool(text)

    _, parsed = wait_for_listing(cdp, RESDEX_LISTING, 45, stop=naukri_refused)
    current_url = cdp.evaluate("location.href") or ""
    result_tab = None
    if "/v3/search" not in current_url:
        # Results can open in a new tab
        for tab_id, url in tab_ids().items():
            if tab_id not in before_tabs and "/v3/search" in url:
                result_tab = tab_id
                current_url = url
                break
    if "/v3/search" not in current_url:
        fail("SEARCH_DID_NOT_RUN", " | ".join(refusals or cdp.evaluate(PAGE_ERRORS_JS) or []) or None, form=form)
    total = parsed.get("totalResumes") if isinstance(parsed, dict) else None
    if total is None and result_tab is None:
        for _ in range(20):
            counted = cdp.evaluate(COUNT_JS)
            if counted:
                total = int(counted)
                break
            time.sleep(1.0)
    query = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(current_url).query))
    out({
        "ok": True,
        "url": current_url,
        "sid": query.get("sid", ""),
        "sidGroupId": query.get("sidGroupId", ""),
        "totalResumes": total,
        "form": form,
        "steps": steps,
    })

FIND_TEXT_TARGET_JS = r"""
((pattern, scope) => {
  // The smallest visible element whose own text matches, inside scope when given
  const visible = (element) => { const r = element.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const area = (element) => { const r = element.getBoundingClientRect(); return r.width * r.height; };
  const regex = new RegExp(pattern, 'i');
  const root = scope ? (document.querySelector(scope) || document) : document;
  const found = [...root.querySelectorAll('a, button, span, li, div, label')]
    .filter((element) => visible(element) && element.children.length <= 2 && regex.test((element.innerText || '').trim()))
    .sort((left, right) => area(left) - area(right))[0];
  if (!found) return JSON.stringify({ found: false });
  found.scrollIntoView({ block: 'center' });
  const r = found.getBoundingClientRect();
  return JSON.stringify({ found: true, text: (found.innerText || '').trim().slice(0, 40), x: r.left + r.width / 2, y: r.top + r.height / 2 });
})
"""

HIRING_CURRENT_PAGE_JS = r"""
(() => {
  const value = document.querySelector('.page-value');
  const match = value ? (value.innerText || '').match(/Page\s*(\d+)/i) : null;
  if (match) return match[1];
  const active = document.querySelector('.pagination .active, [aria-current="page"], .page-item.active, .pageNo.selected');
  return active ? (active.innerText || '').trim() : '';
})()
"""

HIRING_PAGE_ARROW_JS = r"""
((direction) => {
  // The enabled "go to next/previous page" arrow, not the first/last jumps
  const visible = (element) => { const r = element.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const label = new RegExp('^go to ' + direction + ' page$', 'i');
  const button = [...document.querySelectorAll('button[aria-label]')]
    .filter((element) => label.test(element.getAttribute('aria-label') || '') && visible(element))
    .find((element) => !element.disabled && element.getAttribute('aria-disabled') !== 'true' && !/disabled/.test(element.className));
  if (!button) return JSON.stringify({ found: false });
  button.scrollIntoView({ block: 'center' });
  const r = button.getBoundingClientRect();
  return JSON.stringify({ found: true, text: direction, x: r.left + r.width / 2, y: r.top + r.height / 2 });
})
"""

SELECT_ALL_JS = r"""
(() => {
  // The header checkbox of the applies list: a visible checkbox labelled
  // select all, else the first visible checkbox above the first row
  const visible = (element) => { const r = element.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const boxes = [...document.querySelectorAll('input[type="checkbox"], [role="checkbox"]')];
  const labelled = boxes.find((box) => /select\s*all/i.test((box.closest('label, div') || box).innerText || '') || /select\s*all/i.test(box.getAttribute('aria-label') || ''));
  const target = labelled || boxes.find((box) => visible(box) || visible(box.parentElement));
  if (!target) return JSON.stringify({ found: false });
  // Hidden native inputs are drawn by a sibling; click what is drawn
  const drawn = visible(target) ? target : (target.parentElement || target);
  drawn.scrollIntoView({ block: 'center' });
  const r = drawn.getBoundingClientRect();
  const checked = target.checked === true || target.getAttribute('aria-checked') === 'true';
  return JSON.stringify({ found: true, checked, x: r.left + r.width / 2, y: r.top + r.height / 2 });
})()
"""

COUNT_SELECTED_JS = r"""
(() => {
  const boxes = [...document.querySelectorAll('input[type="checkbox"], [role="checkbox"]')];
  const checked = boxes.filter((box) => box.checked === true || box.getAttribute('aria-checked') === 'true').length;
  const banner = (document.body.innerText.match(/(\d+)\s+(?:candidates?\s+)?selected/i) || [])[1];
  return JSON.stringify({ checked, banner: banner ? Number(banner) : null });
})()
"""


def read_rows(path):
    # Header -> cell text per row, plus the row's hiring.naukri.com hyperlink
    lower = path.lower()
    if lower.endswith(".csv"):
        import csv
        with open(path, newline="", encoding="utf-8-sig") as handle:
            return [dict(row) for row in csv.DictReader(handle)]
    if lower.endswith(".xls"):
        try:
            import xlrd
        except ImportError:
            import subprocess
            subprocess.run([sys.executable, "-m", "pip", "install", "--quiet", "xlrd"], check=False)
            import xlrd
        sheet = xlrd.open_workbook(path).sheet_by_index(0)
        headers = [str(cell.value).strip() for cell in sheet.row(0)]
        links = {}
        for link in getattr(sheet, "hyperlink_list", []) or []:
            links.setdefault(link.frowx, link.url_or_path)
        rows = []
        for index in range(1, sheet.nrows):
            row = {headers[col]: str(sheet.cell_value(index, col)).strip() for col in range(len(headers)) if headers[col]}
            if index in links and "naukri.com" in str(links[index]):
                row["hiringNaukriUrl"] = links[index]
            rows.append(row)
        return rows
    try:
        import openpyxl
    except ImportError:
        import subprocess
        subprocess.run([sys.executable, "-m", "pip", "install", "--quiet", "openpyxl"], check=False)
        import openpyxl
    sheet = openpyxl.load_workbook(path, read_only=False, data_only=True).worksheets[0]
    all_rows = list(sheet.iter_rows())
    if not all_rows:
        return []
    headers = [str(cell.value).strip() if cell.value is not None else "" for cell in all_rows[0]]
    rows = []
    for cells in all_rows[1:]:
        row = {}
        for header, cell in zip(headers, cells):
            if header and cell.value is not None and str(cell.value).strip() != "":
                row[header] = str(cell.value).strip()
            link = getattr(cell.hyperlink, "target", None) if cell.hyperlink else None
            if link and "naukri.com" in link and "hiringNaukriUrl" not in row:
                row["hiringNaukriUrl"] = link
        if row:
            rows.append(row)
    return rows


if mode == "download_hiring_page":
    import glob, os
    page_number = int(args.get("pageNo", 1))
    download_dir = args["downloadDir"]
    os.makedirs(download_dir, exist_ok=True)
    cdp.send("Page.setDownloadBehavior", {"behavior": "allow", "downloadPath": download_dir})

    listing = None
    # The applies list shows "Page N of M" and icon-only arrow buttons
    # (aria-label "go to next page"); older layouts have numbered links
    current_page = cdp.evaluate(HIRING_CURRENT_PAGE_JS) or ""
    if current_page != str(page_number) and (page_number > 1 or current_page not in ("", "1")):
        target = json.loads(cdp.evaluate(FIND_TEXT_TARGET_JS + "('^" + str(page_number) + "$', '.pagination, [class*=pagination], [class*=Pagination]')") or "{}")
        if target.get("found"):
            cdp.click(target["x"], target["y"])
            _, listing = wait_for_listing(cdp, HIRING_LISTING, 45)
            steps.append("page:" + ("listing" if listing is not None else "no listing"))
            time.sleep(1.5 + random.random())
        else:
            for _ in range(30):
                current_page = cdp.evaluate(HIRING_CURRENT_PAGE_JS) or ""
                if current_page == str(page_number):
                    break
                direction = "previous" if current_page.isdigit() and int(current_page) > page_number else "next"
                arrow = json.loads(cdp.evaluate(HIRING_PAGE_ARROW_JS + "('" + direction + "')") or "{}")
                if not arrow.get("found"):
                    arrow = json.loads(cdp.evaluate(FIND_TEXT_TARGET_JS + "('^(next|›|>)$', '.pagination, [class*=pagination], [class*=Pagination]')") or "{}") if direction == "next" else {}
                if not arrow.get("found"):
                    out({"ok": False, "error": "NO_PAGE_CONTROL", "detail": "No pagination control for page " + str(page_number) + " (on page " + (current_page or "?") + ")", "steps": steps})
                cdp.click(arrow["x"], arrow["y"])
                _, listing = wait_for_listing(cdp, HIRING_LISTING, 45)
                steps.append("page:" + direction + ":" + ("listing" if listing is not None else "no listing"))
                time.sleep(1.5 + random.random())
            if (cdp.evaluate(HIRING_CURRENT_PAGE_JS) or "") != str(page_number):
                out({"ok": False, "error": "NO_PAGE_CONTROL", "detail": "Could not reach page " + str(page_number), "steps": steps})

    current_url = cdp.evaluate("location.href") or tab_url
    if logged_out(current_url):
        out({"ok": False, "error": "NAUKRI_LOGGED_OUT", "detail": "Naukri redirected to the login page (session expired)", "url": current_url[:300]})

    box = json.loads(cdp.evaluate(SELECT_ALL_JS) or "{}")
    if not box.get("found"):
        out({"ok": False, "error": "NO_SELECT_ALL", "detail": "No select-all checkbox on the applies list", "url": current_url[:300]})
    if not box.get("checked"):
        cdp.click(box["x"], box["y"])
        time.sleep(0.8)
    selected = json.loads(cdp.evaluate(COUNT_SELECTED_JS) or "{}")
    steps.append("selected:" + str(selected.get("banner") or selected.get("checked")))
    if (selected.get("banner") or 0) == 0 and (selected.get("checked") or 0) <= 1:
        out({"ok": False, "error": "SELECT_ALL_FAILED", "detail": json.dumps(selected), "steps": steps})

    # Naukri names every page's Excel after the job and the day, so page 2 (or
    # a later run) overwrites page 1's file under the same name: clear the
    # folder first, so any file that appears is this page's
    for old_file in glob.glob(os.path.join(download_dir, "*")):
        try:
            os.remove(old_file)
        except OSError:
            pass
    before = set(glob.glob(os.path.join(download_dir, "*")))
    started = time.time()
    button = json.loads(cdp.evaluate(FIND_TEXT_TARGET_JS + "('^download\\\\s*(as\\\\s*)?excel$|^excel$', '')") or "{}")
    if not button.get("found"):
        button = json.loads(cdp.evaluate(FIND_TEXT_TARGET_JS + "('^download$', '')") or "{}")
    if not button.get("found"):
        out({"ok": False, "error": "NO_DOWNLOAD_BUTTON", "detail": "No Download Excel control", "steps": steps})
    cdp.click(button["x"], button["y"])
    time.sleep(1.0)
    # Download may open a menu of formats
    menu = json.loads(cdp.evaluate(FIND_TEXT_TARGET_JS + "('^(excel|download excel|xlsx|xls)$', '')") or "{}")
    if menu.get("found") and (menu.get("x"), menu.get("y")) != (button.get("x"), button.get("y")):
        cdp.click(menu["x"], menu["y"])

    path = None
    while time.time() - started < 90:
        fresh = [
            name for name in glob.glob(os.path.join(download_dir, "*"))
            if (name not in before or os.path.getmtime(name) >= started)
            and not name.endswith(".crdownload") and os.path.getsize(name) > 0
        ]
        if fresh:
            # The newest file created after the click
            path = max(fresh, key=os.path.getmtime)
            break
        time.sleep(1.0)
    if path is None:
        out({"ok": False, "error": "NO_DOWNLOAD", "detail": "No file arrived in 90 s", "steps": steps})

    try:
        rows = read_rows(path)
    except Exception as error:
        out({"ok": False, "error": "BAD_EXCEL", "detail": str(error)[:300], "steps": steps})
    with open(args["outPath"], "w", encoding="utf-8") as handle:
        json.dump(rows, handle)
    total_text = cdp.evaluate(r"(() => (document.body.innerText.match(/(\d[\d,]*)\s+(?:applies|applications|candidates|responses)\b/i) || [])[1] || '')()") or ""
    total = int(total_text.replace(",", "")) if total_text.replace(",", "").isdigit() else None
    if listing is not None:
        total = summary_of(listing, current_url).get("totalResumes") or total
    out({"ok": True, "pageNo": page_number, "count": len(rows), "totalResumes": total, "file": os.path.basename(path), "url": current_url[:300], "otherTabs": other_tab_urls, "steps": steps})

# capture_hiring_inbox: a folder of the applies list that has no Excel export
# (Others: applies outside the job's filters). The folder only changes through
# its dropdown, so pick it once, keep the request the page sends, and replay it
# with the page wanted at 160 rows.
FOLDER_LABELS = {"OTHERS": "Others", "APPLY_INBOX": "Apply Inbox"}

FOCUSED_FOLDER_JS = r"""
(() => {
  const button = [...document.querySelectorAll('button')].find((element) => /focusedItem/.test(String(element.className || '')));
  if (!button) return JSON.stringify({ found: false });
  button.scrollIntoView({ block: 'center' });
  const r = button.getBoundingClientRect();
  return JSON.stringify({ found: true, label: (button.innerText || '').trim().split('\n')[0], x: r.left + r.width / 2, y: r.top + r.height / 2 });
})()
"""

FOLDER_ITEM_JS = r"""
((label) => {
  const item = [...document.querySelectorAll('[class*=itemContainer]')].find((element) => (element.innerText || '').trim().startsWith(label));
  if (!item) return JSON.stringify({ found: false });
  const r = item.getBoundingClientRect();
  return JSON.stringify({ found: true, x: r.left + r.width / 2, y: r.top + r.height / 2 });
})
"""


def inbox_text(value):
    return "" if value is None else str(value).strip()


# Inbox fields that identify, track or contact the applicant: never evidence
INBOX_DROPPED_KEYS = {
    "phoneNumber", "callTrackingParams", "callStatusList", "photo", "profileImageUrl",
    "resumeId", "jobSeekerUserId", "clientId", "companyId", "oldApplicationId",
    "applicationId", "jobId", "scores", "folder", "actionPending", "isViewed",
    "isAirexViewed", "applyTypeValue", "lastDownloadedOn", "featuredCandidate",
}


def inbox_rupees(ctc):
    if not isinstance(ctc, dict):
        return 0
    absolute = ctc.get("absolute")
    if isinstance(absolute, (int, float)) and absolute > 0:
        return int(absolute)
    return int(float(ctc.get("lacs") or 0) * 100000 + float(ctc.get("thousands") or 0) * 1000)


def inbox_row(application, job_id, folder_label):
    # Shaped like a row of the applies Excel, so the Hiring transformer reads
    # it, plus every other field of the application, so nothing the list
    # shows is lost before the judge reads it
    experience = application.get("experience") or {}
    ctc = application.get("ctc") or {}
    rupees = inbox_rupees(ctc)
    raw = {
        key: value
        for key, value in application.items()
        if key not in INBOX_DROPPED_KEYS and value not in (None, "", [], {})
    }
    work = [item for item in (application.get("workExp") or []) if isinstance(item, dict)]
    education = [item for item in (application.get("education") or []) if isinstance(item, dict)]
    current = work[0] if work else {}
    history = "; ".join(
        inbox_text(item.get("designation")) + " at " + inbox_text(item.get("company"))
        for item in work[:5]
        if item.get("designation") or item.get("company")
    )
    years = float(experience.get("years") or 0) + float(experience.get("months") or 0) / 12
    graduate = next((item for item in education if "Under" in inbox_text(item.get("degreeType"))), {})
    post_graduate = next((item for item in education if "Post" in inbox_text(item.get("degreeType"))), {})
    return {
        **raw,
        "Name": inbox_text(application.get("name")),
        "Curr. Company name": inbox_text(current.get("company") or application.get("companyName")),
        "Curr. Company Designation": inbox_text(current.get("designation")),
        "Total Experience": ("%.1f" % years) if experience else "",
        "Current Location": inbox_text(application.get("currentCity")),
        "Preferred Locations": inbox_text(application.get("preferredLocations")),
        "Annual Salary": str(rupees) if rupees > 0 else "",
        "Key Skills": inbox_text(application.get("keySkills")),
        "Resume Headline": history,
        "Notice period/ Availability to join": inbox_text(application.get("noticePeriod")),
        "Industry": inbox_text(application.get("industry")),
        "UG Degree": inbox_text(graduate.get("degree")),
        "UG University/Institute Name": inbox_text(graduate.get("institute")),
        "PG Degree": inbox_text(post_graduate.get("degree")),
        "PG University/Institute name": inbox_text(post_graduate.get("institute")),
        "Applies folder": folder_label,
        "hiringNaukriUrl": "https://hiring.naukri.com/hiring/" + job_id + "/apply/" + inbox_text(application.get("applicationId")),
    }


if mode == "capture_hiring_inbox":
    folder = str(args.get("folder") or "OTHERS").upper()
    folder_label = FOLDER_LABELS.get(folder, folder.title())
    page_number = int(args.get("pageNo", 1))
    applies_url = tab_url.split("?")[0].split("#")[0]
    job_match = re.search(r"/hiring/(\d+)/applies", applies_url)
    if not job_match:
        out({"ok": False, "error": "NOT_APPLIES_LIST", "detail": "Open the job's applies list (hiring.naukri.com/hiring/<job id>/applies) first", "url": tab_url[:300]})
    job_id = job_match.group(1)
    cdp.send("Page.navigate", {"url": applies_url})
    time.sleep(10)
    if logged_out(cdp.evaluate("location.href") or ""):
        out({"ok": False, "error": "NAUKRI_LOGGED_OUT", "detail": "The Naukri tab went to the login page", "url": applies_url})
    captured = None
    for attempt in range(3):
        menu = json.loads(cdp.evaluate(FOCUSED_FOLDER_JS) or "{}")
        if not menu.get("found"):
            steps.append("folder menu missing")
            time.sleep(4)
            continue
        cdp.click(menu["x"], menu["y"])
        time.sleep(1.5)
        item = json.loads(cdp.evaluate(FOLDER_ITEM_JS + "(" + json.dumps(folder_label) + ")") or "{}")
        if not item.get("found"):
            steps.append("folder item missing: " + folder_label)
            continue
        cdp.click(item["x"], item["y"])
        deadline = time.time() + 25
        while time.time() < deadline and captured is None:
            event = cdp.next_event(deadline)
            if not event or event.get("method") != "Network.requestWillBeSent":
                continue
            request = event.get("params", {}).get("request", {})
            if request.get("method") != "POST" or not request.get("url", "").endswith("/inbox"):
                continue
            try:
                body = json.loads(request.get("postData") or "{}")
            except ValueError:
                continue
            if str((body.get("filters") or {}).get("folder") or "").upper() == folder:
                captured = {"url": request["url"], "headers": request.get("headers", {}), "body": body}
        if captured is not None:
            break
    if captured is None:
        out({"ok": False, "error": "NO_FOLDER_REQUEST", "detail": "Picking the " + folder_label + " folder sent no inbox request", "steps": steps})
    body = captured["body"]
    body["pagination"] = {"pageNo": page_number, "pageSize": size}
    headers = {
        key: value for key, value in captured["headers"].items()
        if key.lower() not in ("user-agent", "referer", "content-length") and not key.lower().startswith("sec-")
    }
    reply = cdp.evaluate(
        "fetch(" + json.dumps(captured["url"]) + ", {method: 'POST', credentials: 'include', headers: "
        + json.dumps(headers) + ", body: " + json.dumps(json.dumps(body))
        + "}).then(async (response) => response.status + '|' + (await response.text()))"
    ) or ""
    status, _, text = reply.partition("|")
    try:
        parsed = json.loads(text)
    except ValueError:
        out({"ok": False, "error": "INBOX_FAILED", "detail": ("HTTP " + status + ": " + text[:200]), "steps": steps})
    applications = parsed.get("applications") or []
    rows = [inbox_row(application, job_id, folder_label) for application in applications if isinstance(application, dict)]
    with open(args["outPath"], "w", encoding="utf-8") as handle:
        json.dump(rows, handle)
    out({"ok": True, "pageNo": page_number, "count": len(rows), "totalResumes": parsed.get("totalFilteredApplications"), "url": applies_url + "?folder=" + folder.lower(), "otherTabs": other_tab_urls, "steps": steps})

out({"ok": False, "error": "UNKNOWN_MODE"})
`;

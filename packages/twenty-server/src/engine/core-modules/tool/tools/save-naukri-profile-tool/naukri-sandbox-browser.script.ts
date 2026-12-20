// Python run inside the computer sandbox. It drives the Naukri tab over the
// Chrome debugging port (the same port the computer tool uses) and prints one
// `ARX_RESULT:{json}` line. Listing bodies are written to a sandbox file, never
// printed: exec stdout is capped at 8 KB and a 160-row Resdex page is ~800 KB.
//
// Modes (JSON args, base64 encoded, in argv[1]):
//   set_page_size  { portal, size, tabUrlContains? }
//     Opens the page-size dropdown with real mouse events and picks `size`,
//     then checks the listing reloaded at that size. Resdex falls back to
//     `resPerPage=<size>` in the URL when the dropdown is not found.
//   capture_resdex_page  { pageNo, size, tabUrlContains?, outPath }
//     Loads the Resdex search at `pageNo` / `size` and saves the listing
//     response (`tuples`, `totalResumes`, …) to `outPath`.
export const NAUKRI_SANDBOX_BROWSER_SCRIPT = String.raw`
import base64, json, random, sys, time, urllib.parse, urllib.request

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

host = HOSTS.get(portal, HOSTS["resdex"])
tabs = [
    target for target in targets
    if target.get("type") == "page"
    and host in target.get("url", "")
    and url_filter in target.get("url", "")
]
if portal == "resdex":
    search_tabs = [tab for tab in tabs if "/v3/search" in tab.get("url", "")]
    tabs = search_tabs or tabs
if not tabs:
    out({"ok": False, "error": "NO_TAB", "detail": "No " + host + " tab is open" + (" matching " + url_filter if url_filter else "")})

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


def wait_for_listing(cdp, marker, timeout_seconds, accept=None):
    # The listing XHR for the page. Other scripts running in the same tab call
    # the same endpoint, so accept() filters to the response this action caused
    deadline = time.time() + timeout_seconds
    pending = {}
    while time.time() < deadline:
        event = cdp.next_event(deadline)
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
  // A native select near a "Show" label: set it the way a user would
  const select = [...document.querySelectorAll('select')].find((element) =>
    [...element.options].some((option) => option.value === target || option.text.trim() === target));
  if (select) {
    const option = [...select.options].find((item) => item.value === target || item.text.trim() === target);
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    setter.call(select, option.value);
    select.dispatchEvent(new Event('input', { bubbles: true }));
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return JSON.stringify({ found: true, kind: 'select' });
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

out({"ok": False, "error": "UNKNOWN_MODE"})
`;

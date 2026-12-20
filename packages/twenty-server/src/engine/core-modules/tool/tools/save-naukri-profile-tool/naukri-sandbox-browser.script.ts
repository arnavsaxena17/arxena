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
//   download_hiring_page  { pageNo, tabUrlContains?, outPath, downloadDir }
//     On the Hiring applies list: goes to `pageNo`, ticks select-all, clicks
//     Download Excel, waits for the file in `downloadDir` and saves its rows
//     (header -> cell, plus the row's hiring.naukri.com link) to `outPath`.
//
// Every click is Input.dispatchMouseEvent at an element's centre, which the
// page sees as isTrusted: true. Never element.click() or dispatchEvent.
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

# seed_extension: log arx-crx in as the workspace member and switch it to agent
# mode. Runs in the extension's own context (its service worker, or its popup
# page when the worker is asleep), the only place chrome.storage can be set.
if mode == "seed_extension":
    extension_dir = args.get("extensionDir") or "/tmp/arx-extension"

    def rpc(connection, message_id, method, params=None):
        connection.send(json.dumps({"id": message_id, "method": method, "params": params or {}}))
        while True:
            message = json.loads(connection.recv())
            if message.get("id") == message_id:
                if "error" in message:
                    raise RuntimeError(method + ": " + json.dumps(message["error"])[:300])
                return message.get("result", {})

    try:
        version = json.load(urllib.request.urlopen("http://127.0.0.1:9222/json/version", timeout=5))
        browser = websocket.create_connection(version["webSocketDebuggerUrl"], timeout=30, suppress_origin=True)
        listed = rpc(browser, 1, "Extensions.getExtensions").get("extensions", [])
    except Exception as error:
        out({"ok": False, "error": "CDP_UNAVAILABLE", "detail": str(error)[:200]})
    extension_id = next((item.get("id") for item in listed if item.get("path") == extension_dir), None)
    if not extension_id:
        out({"ok": False, "error": "NO_EXTENSION", "detail": "arx-crx is not loaded from " + extension_dir})
    prefix = "chrome-extension://" + extension_id + "/"

    def extension_target(listing, wanted_id=None):
        for target in listing:
            if wanted_id is not None and target.get("id") == wanted_id:
                return target
            if wanted_id is None and target.get("type") == "service_worker" and target.get("url", "").startswith(prefix):
                return target
        return None

    worker = extension_target(targets)
    opened = None
    if worker is None:
        try:
            with open(extension_dir + "/manifest.json", encoding="utf-8") as handle:
                manifest = json.load(handle)
            page = (manifest.get("action") or {}).get("default_popup") or "manifest.json"
            opened = rpc(browser, 2, "Target.createTarget", {"url": prefix + page.lstrip("/"), "background": True}).get("targetId")
            time.sleep(2.0)
            listing = json.load(urllib.request.urlopen("http://127.0.0.1:9222/json/list", timeout=5))
            worker = extension_target(listing) or extension_target(listing, opened)
        except Exception as error:
            out({"ok": False, "error": "EXTENSION_ASLEEP", "detail": str(error)[:200]})
    if worker is None or not worker.get("webSocketDebuggerUrl"):
        out({"ok": False, "error": "EXTENSION_ASLEEP", "detail": "No extension context to write storage from"})

    expression = "chrome.storage.local.set(" + json.dumps(args.get("storage") or {}) + ").then(() => 'ok')"
    try:
        context = websocket.create_connection(worker["webSocketDebuggerUrl"], timeout=30, suppress_origin=True)
        result = rpc(context, 1, "Runtime.evaluate", {"expression": expression, "awaitPromise": True, "returnByValue": True})
        context.close()
    except Exception as error:
        out({"ok": False, "error": "SEED_FAILED", "detail": str(error)[:200]})
    if opened:
        try:
            rpc(browser, 3, "Target.closeTarget", {"targetId": opened})
        except Exception:
            pass
    if result.get("result", {}).get("value") != "ok":
        out({"ok": False, "error": "SEED_FAILED", "detail": json.dumps(result)[:200]})
    out({"ok": True, "extensionId": extension_id})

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
        # A person does not click twice in the same few hundred milliseconds
        time.sleep(0.3 + random.random() * 0.5)

    def key(self, name):
        codes = {"ArrowDown": 40, "ArrowUp": 38, "Enter": 13}
        for event_type in ("keyDown", "keyUp"):
            self.send("Input.dispatchKeyEvent", {"type": event_type, "key": name, "code": name, "windowsVirtualKeyCode": codes.get(name, 0)})
        time.sleep(0.15)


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
    current_page = cdp.evaluate(r"(() => { const active = document.querySelector('.pagination .active, [aria-current=\"page\"], .page-item.active, .pageNo.selected'); return active ? (active.innerText || '').trim() : ''; })()") or ""
    if current_page != str(page_number) and page_number > 1:
        target = json.loads(cdp.evaluate(FIND_TEXT_TARGET_JS + "('^" + str(page_number) + "$', '.pagination, [class*=pagination], [class*=Pagination]')") or "{}")
        if not target.get("found"):
            # The numbered link is not shown: step with the next control
            target = json.loads(cdp.evaluate(FIND_TEXT_TARGET_JS + "('^(next|›|>)$', '.pagination, [class*=pagination], [class*=Pagination]')") or "{}")
        if not target.get("found"):
            out({"ok": False, "error": "NO_PAGE_CONTROL", "detail": "No pagination control for page " + str(page_number)})
        cdp.click(target["x"], target["y"])
        _, listing = wait_for_listing(cdp, HIRING_LISTING, 45)
        steps.append("page:" + ("listing" if listing is not None else "no listing"))
        time.sleep(1.5 + random.random())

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
            name for name in set(glob.glob(os.path.join(download_dir, "*"))) - before
            if not name.endswith(".crdownload") and os.path.getsize(name) > 0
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

out({"ok": False, "error": "UNKNOWN_MODE"})
`;

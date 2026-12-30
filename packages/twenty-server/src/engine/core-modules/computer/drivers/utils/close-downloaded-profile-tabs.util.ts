// Python shared by the scripts that open profile tabs in the sandbox. Resdex
// names a CV after the profile tab's title ("Dr. P.N. Singh - 31 Year(s)" ->
// "Naukri_DrPNSingh[30+].doc"), so a tab whose file arrived after it loaded is
// finished. A tab without its file stays: reopening it costs a CV view.
// shortcut: Resdex previews only, extend when Hiring CV file names are known
export const CLOSE_DOWNLOADED_PROFILE_TABS_PYTHON = String.raw`
import html, json, os, re, urllib.request

def profile_name(text):
    return re.sub(r"[\W_]", "", text).lower()

def page_loaded_at(page):
    import websocket
    connection = websocket.create_connection(page["webSocketDebuggerUrl"], timeout=3, suppress_origin=True)
    try:
        connection.send(json.dumps({"id": 1, "method": "Runtime.evaluate", "params": {"expression": "performance.timeOrigin / 1000", "returnByValue": True}}))
        while True:
            message = json.loads(connection.recv())
            if message.get("id") == 1:
                return message["result"]["result"]["value"]
    finally:
        connection.close()

def downloaded_profile_tabs(pages, directory, loaded_at):
    downloads = {}
    for filename in os.listdir(directory):
        match = re.match(r"Naukri_(.+?)\[.*\.(pdf|docx?|rtf)$", filename, re.I)
        if match:
            downloads.setdefault(profile_name(match.group(1)), []).append(os.path.getmtime(os.path.join(directory, filename)))
    tabs = {}
    for page in pages:
        match = re.match(r"(.+) - \d+ Year\(s\)", html.unescape(page.get("title", "")))
        if match and "resdex.naukri.com/v3/preview" in page.get("url", ""):
            tabs.setdefault(profile_name(match.group(1)), []).append(page)
    finished = []
    for name, same_name in tabs.items():
        if name not in downloads:
            continue
        try:
            newest_load = max(loaded_at(page) for page in same_name)
        except Exception:
            continue
        # Namesakes: one file cannot show which of two open tabs it came from
        if sum(saved_at > newest_load for saved_at in downloads[name]) >= len(same_name):
            finished.extend(same_name)
    return finished

# Call it with the next page already open: Chrome exits with its last tab
def close_downloaded_profile_tabs(port):
    base = "http://127.0.0.1:%d/json/" % port
    try:
        pages = [target for target in json.load(urllib.request.urlopen(base + "list", timeout=5)) if target.get("type") == "page"]
        for page in downloaded_profile_tabs(pages, os.path.expanduser("~/Downloads"), page_loaded_at):
            urllib.request.urlopen(base + "close/" + page["id"], timeout=5).close()
    except Exception:
        pass
`;

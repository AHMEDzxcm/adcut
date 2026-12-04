const info = await chrome.runtime.sendMessage({ type: 'blocked-info' }).catch(() => null);
const url = info && info.url;
if (url) {
  const box = document.getElementById('url');
  box.textContent = url;
  box.hidden = false;
  const p = document.getElementById('proceed');
  p.hidden = false;
  p.addEventListener('click', () => chrome.runtime.sendMessage({ type: 'blocked-proceed', url }));
}
document.getElementById('back').addEventListener('click', async () => {
  if (history.length > 1) { history.back(); return; }
  const tab = await chrome.tabs.getCurrent();
  if (tab) chrome.tabs.remove(tab.id);
});

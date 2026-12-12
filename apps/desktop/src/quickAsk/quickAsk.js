// The quick-ask panel: type, Enter sends to the last Bot, Esc closes, Shift+Enter is a new line.
if (new URLSearchParams(location.search).get("motion") === "reduced") document.documentElement.dataset.motion = "reduced";
const form = document.getElementById("form");
const text = document.getElementById("text");
const to = document.getElementById("to");
const status = document.getElementById("status");
let sending = false;

// The window follows the panel's height (8px of body padding above and below).
const fit = () => {
  text.style.height = "auto";
  text.style.height = `${text.scrollHeight}px`;
  window.quickAsk.resize(Math.ceil(form.getBoundingClientRect().height) + 16);
};

async function refresh() {
  form.dataset.state = "idle";
  status.textContent = "";
  const target = await window.quickAsk.target();
  to.textContent = target ? `To ${target.name}` : "No Bot yet";
  text.placeholder = target ? `Ask ${target.name}` : "Open OpenBots to make a Bot first";
  text.disabled = target === null;
  text.focus();
  fit();
}

async function send() {
  const value = text.value.trim();
  if (value === "" || sending) return;
  sending = true;
  status.textContent = "Sending…";
  const result = await window.quickAsk.send(value);
  sending = false;
  if (!result.ok) {
    form.dataset.state = "error";
    status.textContent = result.error;
    return;
  }
  status.textContent = `Sent to ${result.name}`;
  text.value = "";
  form.dataset.state = "sent";
  setTimeout(() => window.quickAsk.close(), 220);
}

text.addEventListener("input", fit);
text.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    void send();
  } else if (event.key === "Escape") {
    // Hidden at once; "sent" (transparent) makes the next open fade in.
    form.dataset.state = "sent";
    window.quickAsk.close();
  }
});
form.addEventListener("submit", (event) => {
  event.preventDefault();
  void send();
});
window.quickAsk.onShow(() => void refresh());
void refresh();

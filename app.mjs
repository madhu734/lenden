const endpoint = "https://efljudb.duckdns.org";
const sessionKey = "lenden.owner.token";
const settingsId = "currentbaseline";
const categories = {
  food: "খাবার", transport: "যাতায়াত", shopping: "কেনাকাটা",
  shoping: "কেনাকাটা", extra: "অন্যান্য", income: "আয়",
};
const methods = { Cash: "ক্যাশ", Bkash: "বিকাশ", "3rd party": "থার্ড পার্টি" };
const currency = new Intl.NumberFormat("bn-BD", { maximumFractionDigits: 2 });
const calendar = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit", day: "2-digit",
});
const $ = (selector, host = document) => host.querySelector(selector);
const state = {
  token: localStorage.getItem(sessionKey), otp: null, settings: null,
  people: [], transactions: [], expenses: [], balances: new Map(), fileToken: null,
};
const cents = (amount) => Math.round(Number(amount || 0) * 100);
const sum = (rows) => rows.reduce((total, row) => total + cents(row.amount), 0);
const money = (amount) => (amount < 0 ? "−" : "") + "৳" + currency.format(Math.abs(amount) / 100);
function dateKey(date = new Date()) {
  const parts = Object.fromEntries(calendar.formatToParts(date).map(({ type, value }) => [type, value]));
  return parts.year + "-" + parts.month + "-" + parts.day;
}
function entryDay(record) { return (record.entry_date || record.created).slice(0, 10); }
function storedDate(day) { return day + " 12:00:00.000Z"; }
function apiRecords(collection, id = "") {
  return "/api/collections/" + collection + "/records" + (id ? "/" + encodeURIComponent(id) : "");
}
async function api(path, { method = "GET", body, token = state.token } = {}) {
  const headers = new Headers();
  if (token) headers.set("Authorization", token);
  if (body && !(body instanceof FormData)) headers.set("Content-Type", "application/json");
  const response = await fetch(endpoint + path, {
    method, headers, cache: "no-store",
    body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
  });
  if (!response.ok) {
    const error = new Error("PocketBase returned " + response.status);
    error.status = response.status;
    throw error;
  }
  return response.status === 204 ? null : response.json();
}
async function readAll(collection, sort = "id") {
  const rows = [];
  for (let page = 1; ; page++) {
    const data = await api(apiRecords(collection) + "?" + new URLSearchParams({ page, perPage: 150, sort }));
    rows.push(...data.items);
    if (page >= data.totalPages) return rows;
  }
}
function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (x) => x.toString(16).padStart(2, "0")).join("").slice(0, 15);
}
async function createOnce(collection, data, id) {
  try {
    return await api(apiRecords(collection), { method: "POST", body: { ...data, id } });
  } catch (error) {
    const found = await api(apiRecords(collection, id)).catch(() => null);
    if (found) return found;
    throw error;
  }
}
function formValues(form) { return Object.fromEntries(new FormData(form)); }
function flash(message, error = false, dialog = false) {
  const el = $(dialog ? "#dialog-status" : "#status");
  el.textContent = message;
  el.classList.toggle("error", error);
}
function clearSession(message = "") {
  localStorage.removeItem(sessionKey);
  state.token = null;
  state.settings = null;
  state.fileToken = null;
  state.people = [];
  state.expenses = [];
  state.transactions = [];
  state.balances.clear();
  for (const id of ["people", "recent", "history"]) $("#" + id).replaceChildren();
  $("#editor").close();
  $("#dialog-body").replaceChildren();
  $("#sign-out").hidden = true;
  $("#ledger").hidden = true;
  $("#setup").hidden = true;
  $("#login").hidden = false;
  showEmail();
  flash(message);
}
function showEmail() {
  state.otp = null;
  $("#email-form").hidden = false;
  $("#code-form").hidden = true;
  $("#code-form").reset();
}
function saveSession(data) {
  localStorage.setItem(sessionKey, data.token);
  state.token = data.token;
}
function showScreen(key) {
  const screens = ["entry", "people", "history"];
  if (!screens.includes(key)) key = "entry";
  if (location.hash !== "#" + key) history.replaceState(null, "", "#" + key);
  document.querySelectorAll("[data-screen]").forEach((el) => { el.hidden = el.dataset.screen !== key; });
  document.querySelectorAll(".tabs [data-view]").forEach((el) => {
    if (el.dataset.view === key) el.setAttribute("aria-current", "page");
    else el.removeAttribute("aria-current");
  });
}
function node(tag, value, css) {
  const el = document.createElement(tag);
  if (value !== undefined) el.textContent = value;
  if (css) el.className = css;
  return el;
}
function button(label, action, css = "quiet") {
  const element = node("button", label, css);
  element.type = "button";
  element.addEventListener("click", action);
  return element;
}
function amountOfPerson(person) { return cents(state.balances.get(person.id) ?? person.opening_balance); }
function summary() {
  const today = dateKey();
  const month = today.slice(0, 7);
  const income = sum(state.expenses.filter((record) => record.category === "income"));
  const expenses = state.expenses.filter((record) => record.category !== "income");
  const received = sum(state.transactions.filter((record) => record.trx_type === "Received"));
  const gave = sum(state.transactions.filter((record) => record.trx_type === "Gave"));
  const contacts = state.people.map(amountOfPerson);
  $("#cash").textContent = money(cents(state.settings.opening_cash) + income - sum(expenses) + received - gave);
  $("#today-spend").textContent = money(sum(expenses.filter((record) => entryDay(record) === today)));
  $("#month-spend").textContent = money(sum(expenses.filter((record) => entryDay(record).startsWith(month))));
  $("#receivable").textContent = money(-contacts.filter((value) => value < 0).reduce((a, b) => a + b, 0));
  $("#payable").textContent = money(contacts.filter((value) => value > 0).reduce((a, b) => a + b, 0));
}
function allEntries() {
  return [
    ...state.expenses.map((record) => ({ collection: "personal_expenses", record })),
    ...state.transactions.map((record) => ({ collection: "transactions", record })),
  ].sort((a, b) => entryDay(b.record).localeCompare(entryDay(a.record)) || b.record.created.localeCompare(a.record.created));
}
function itemEntry(entry, edit) {
  const { collection, record } = entry;
  const tx = collection === "transactions";
  const positive = tx ? record.trx_type === "Received" : record.category === "income";
  const name = state.people.find((person) => person.id === record.people_id)?.name;
  const title = tx ? (name || "দেনা-পাওনা") + " · " + (positive ? "পেয়েছি" : "দিয়েছি") : categories[record.category] || "অন্যান্য";
  const row = node("li");
  const detail = node("div");
  detail.append(node("strong", title), node("small", [entryDay(record), tx ? methods[record.method] : "", record.note].filter(Boolean).join(" · ")));
  row.append(detail, node("span", (positive ? "+" : "") + money((positive ? 1 : -1) * cents(record.amount)), "value"));
  if (edit) row.append(button("সংশোধন", () => editEntry(collection, record)));
  return row;
}
function renderEntries(container, entries, edit = true) {
  container.replaceChildren(...(entries.length ? entries.map((item) => itemEntry(item, edit)) : [node("li", "এখনও কোনো এন্ট্রি নেই।", "muted")]));
}
function renderPeople() {
  const filter = $("#person-search").value.trim().toLocaleLowerCase();
  const list = $("#people");
  const visible = state.people.filter((person) => person.name.toLocaleLowerCase().includes(filter));
  list.replaceChildren(...visible.map((person) => {
    const row = node("li");
    const label = node("div", undefined, "who");
    if (person.photo && state.fileToken) {
      const photo = node("img", undefined, "person-image");
      photo.alt = "";
      photo.loading = "lazy";
      photo.src = endpoint + "/api/files/" + encodeURIComponent(person.collectionId) + "/" + encodeURIComponent(person.id) + "/" + encodeURIComponent(person.photo) + "?" + new URLSearchParams({ thumb: "80x80", token: state.fileToken });
      label.append(photo);
    }
    const info = node("div");
    const current = amountOfPerson(person);
    info.append(node("strong", person.name), node("small", current < 0 ? "পাব " + money(-current) : current > 0 ? "দেব " + money(current) : "হিসাব মিলে গেছে"));
    label.append(info);
    row.append(label, button("হিসাব দেখো", () => openPerson(person)));
    return row;
  }));
  if (!visible.length) list.append(node("li", filter ? "এই নামে কাউকে পাওয়া যায়নি।" : "এখনও কোনো নাম যোগ করা হয়নি।", "muted"));
}
function renderHistory() {
  const month = $("#history-month").value;
  const kind = $("#history-kind").value;
  const entries = allEntries().filter(({ collection, record }) => (!month || entryDay(record).startsWith(month)) && (kind === "all" || (kind === "expense" ? collection === "personal_expenses" : collection === "transactions")));
  const spending = entries.filter(({ collection, record }) => collection === "personal_expenses" && record.category !== "income");
  const groups = new Map();
  for (const { record } of spending) {
    const label = categories[record.category] || "অন্যান্য";
    groups.set(label, (groups.get(label) ?? 0) + cents(record.amount));
  }
  const grouped = Array.from(groups, ([label, amount]) => label + " " + money(amount)).join(" · ");
  $("#history-total").textContent = spending.length ? "মোট খরচ " + money(sum(spending.map(({ record }) => record))) + (grouped ? " · " + grouped : "") : "";
  renderEntries($("#history"), entries);
}
function render() {
  summary();
  renderEntries($("#recent"), allEntries().slice(0, 4), false);
  renderPeople();
  renderHistory();
}
async function reloadData() {
  const ownerToken = state.token;
  const [people, transactions, expenses, balances] = await Promise.all([
    readAll("people", "name"), readAll("transactions", "-created"),
    readAll("personal_expenses", "-created"), readAll("lenden_balances"),
  ]);
  const file = await api("/api/files/token", { method: "POST" }).catch(() => null);
  if (ownerToken !== state.token) return;
  Object.assign(state, { people, transactions, expenses, balances: new Map(balances.map(({ id, balance }) => [id, balance])), fileToken: file?.token });
  render();
}
async function start() {
  $("#login").hidden = true;
  $("#sign-out").hidden = false;
  const settings = await api(apiRecords("lenden_settings", settingsId)).catch((error) => {
    if (error.status === 404) return null;
    throw error;
  });
  state.settings = settings;
  $("#setup").hidden = !!settings;
  $("#ledger").hidden = !settings;
  if (settings) {
    $("#expense-form").entry_date.min = settings.start_date.slice(0, 10);
    await reloadData();
    showScreen(location.hash.slice(1));
  }
}
function submit(form, handler, dialog = false) {
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (form.dataset.saving) return;
    form.dataset.saving = "true";
    const buttons = Array.from(form.querySelectorAll("button"));
    buttons.forEach((button) => { button.disabled = true; });
    flash("", false, dialog);
    try { await handler(formValues(form)); }
    catch (error) {
      if (error.status === 401 || error.status === 403) clearSession("আবার সাইন ইন করো।");
      else flash(error.uiMessage || "কাজটি করা যায়নি। সংযোগ দেখে আবার চেষ্টা করো।", true, dialog);
    }
    finally {
      delete form.dataset.saving;
      buttons.forEach((button) => { button.disabled = false; });
    }
  });
}
async function refreshAfterSave(message) {
  try { await reloadData(); flash(message); }
  catch { flash(message + " তালিকা আপডেট করতে রিফ্রেশ করো।", true); }
}
function openDialog(title, body) {
  $("#dialog-title").textContent = title;
  $("#dialog-status").textContent = "";
  $("#dialog-body").replaceChildren(body);
  if (!$("#editor").open) $("#editor").showModal();
}
function field(label, name, type = "text", value = "", required = true) {
  const wrapper = node("label", label);
  const input = node("input");
  Object.assign(input, { name, type, value, required });
  if (type === "date") {
    input.min = state.settings?.start_date.slice(0, 10) || "";
    input.max = dateKey();
  }
  if (type === "number") { input.step = "0.01"; input.inputMode = "decimal"; }
  if (name === "note") input.maxLength = 300;
  wrapper.append(input);
  return wrapper;
}
function selectField(label, name, choices, selected) {
  const wrap = node("label", label);
  const select = node("select");
  select.name = name;
  for (const [value, text] of Object.entries(choices)) {
    const option = node("option", text);
    option.value = value;
    option.selected = value === selected;
    select.append(option);
  }
  wrap.append(select);
  return wrap;
}
function editorForm(fields, onSave) {
  const form = node("form", undefined, "stack");
  const save = node("button", "সেভ করো", "primary");
  form.append(...fields, save);
  submit(form, onSave, true);
  return form;
}
function openPerson(person) {
  const body = node("div", undefined, "stack");
  const value = amountOfPerson(person);
  body.append(node("p", value < 0 ? "পাব " + money(-value) : value > 0 ? "দেব " + money(value) : "হিসাব মিলে গেছে"));
  const actions = node("div", undefined, "stack");
  actions.append(
    button(value < 0 ? "আদায় যোগ করো" : "টাকা পেয়েছি", () => editEntry("transactions", null, person, "Received"), "primary"),
    button("টাকা দিয়েছি", () => editEntry("transactions", null, person, "Gave")),
    button("খাতার শুরুর পাওনা", () => openingBalance(person)),
  );
  body.append(actions);
  const entries = allEntries().filter(({ collection, record }) => collection === "transactions" && record.people_id === person.id);
  const list = node("ul", undefined, "items");
  renderEntries(list, entries);
  body.append(list);
  openDialog(person.name, body);
}
function openingBalance(person) {
  const current = cents(person.opening_balance);
  const amount = field("অঙ্ক", "amount", "number", Math.abs(current) / 100);
  $("input", amount).min = "0";
  const form = editorForm([selectField("শুরুর হিসাব", "direction", { receive: "আমি পাব", pay: "আমি দেব" }, current > 0 ? "pay" : "receive"), amount], async ({ direction, amount }) => {
    await api(apiRecords("people", person.id), { method: "PATCH", body: { opening_balance: Number(amount) * (direction === "receive" ? -1 : 1) } });
    $("#editor").close();
    await refreshAfterSave("শুরুর হিসাব সেভ হয়েছে।");
  });
  openDialog("খাতার শুরুর হিসাব", form);
}
function editEntry(collection, record, person, direction) {
  const isTransaction = collection === "transactions";
  const amount = field("অঙ্ক", "amount", "number", record?.amount ?? "");
  $("input", amount).min = ".01";
  const fields = [amount];
  if (isTransaction) {
    fields.push(selectField("ধরন", "trx_type", { Received: "পেয়েছি", Gave: "দিয়েছি" }, record?.trx_type || direction));
    fields.push(selectField("মাধ্যম", "method", methods, record?.method || "Cash"));
  } else {
    const choices = { ...categories };
    delete choices.shoping;
    fields.push(selectField("ক্যাটাগরি", "category", choices, record.category === "shoping" ? "shopping" : record.category));
  }
  fields.push(field("তারিখ", "entry_date", "date", record ? entryDay(record) : dateKey()), field("নোট", "note", "text", record?.note || "", false));
  const id = record?.id || newId();
  const form = editorForm(fields, async (values) => {
    const body = { ...values, amount: Number(values.amount), entry_date: storedDate(values.entry_date) };
    if (isTransaction) body.people_id = person?.id || record.people_id;
    if (record) await api(apiRecords(collection, id), { method: "PATCH", body });
    else await createOnce(collection, body, id);
    $("#editor").close();
    await refreshAfterSave(record ? "সংশোধন সেভ হয়েছে।" : "এন্ট্রি সেভ হয়েছে।");
  });
  if (record) {
    const remove = button("এন্ট্রি মুছো", async () => {
      if (!confirm("এই এন্ট্রি মুছলে হিসাব আবার গণনা হবে। মুছতে চাও?")) return;
      remove.disabled = true;
      try {
        await api(apiRecords(collection, id), { method: "DELETE" });
        $("#editor").close();
        await refreshAfterSave("এন্ট্রি মুছে দেওয়া হয়েছে।");
      } catch { flash("এন্ট্রি মোছা যায়নি। আবার চেষ্টা করো।", true, true); }
      finally { remove.disabled = false; }
    }, "quiet danger");
    form.append(remove);
  }
  openDialog(record ? "এন্ট্রি সংশোধন" : direction === "Received" ? "টাকা পেয়েছি" : "টাকা দিয়েছি", form);
}
submit($("#email-form"), async ({ email }) => {
  const data = await api("/api/collections/lenden_owner/request-otp", { method: "POST", token: null, body: { email: email.trim() } });
  state.otp = data.otpId;
  $("#email-form").hidden = true;
  $("#code-form").hidden = false;
  $("#code-form").code.focus();
  flash("সাইন ইন কোডের জন্য ইমেইল দেখো।");
});
submit($("#code-form"), async ({ code }) => {
  let data;
  try { data = await api("/api/collections/lenden_owner/auth-with-otp", { method: "POST", token: null, body: { otpId: state.otp, password: code } }); }
  catch (error) {
    error.uiMessage = "কোডটি মেলেনি বা মেয়াদ শেষ হয়েছে। নতুন কোড নিতে পারো।";
    throw error;
  }
  saveSession(data);
  showEmail();
  await start();
});
submit($("#setup-form"), async ({ opening_cash, start_date }) => {
  await createOnce("lenden_settings", { opening_cash: Number(opening_cash), start_date: storedDate(start_date) }, settingsId);
  await start();
  flash("নতুন হিসাব শুরু হয়েছে।");
});
submit($("#expense-form"), async (values) => {
  const form = $("#expense-form");
  form.dataset.entryId ||= newId();
  await createOnce("personal_expenses", { ...values, amount: Number(values.amount), entry_date: storedDate(values.entry_date) }, form.dataset.entryId);
  delete form.dataset.entryId;
  form.amount.value = "";
  form.note.value = "";
  await refreshAfterSave(values.category === "income" ? "আয় সেভ হয়েছে।" : "খরচ সেভ হয়েছে।");
  form.amount.focus();
});
$("#expense-categories").addEventListener("change", (event) => {
  $("#save-expense").textContent = event.target.value === "income" ? "আয় সেভ করো" : "খরচ সেভ করো";
});
$("#add-person").addEventListener("click", () => {
  const photo = field("ছবি (ঐচ্ছিক)", "photo", "file", "", false);
  $("input", photo).accept = "image/*";
  const form = editorForm([field("নাম", "name"), photo], async () => {
    const data = new FormData(form);
    if (!data.get("photo")?.size) data.delete("photo");
    data.set("name", String(data.get("name")).trim());
    if (!data.get("name")) throw Object.assign(new Error(), { uiMessage: "নাম লিখো।" });
    await api(apiRecords("people"), { method: "POST", body: data });
    $("#editor").close();
    await refreshAfterSave("নাম যোগ হয়েছে।");
  });
  openDialog("নাম যোগ করো", form);
});
$("#sign-out").addEventListener("click", () => clearSession("সাইন আউট হয়েছে।"));
$("#change-email").addEventListener("click", showEmail);
$("#close-editor").addEventListener("click", () => $("#editor").close());
$("#person-search").addEventListener("input", renderPeople);
$("#history-month").addEventListener("change", renderHistory);
$("#history-kind").addEventListener("change", renderHistory);
$("#reload").addEventListener("click", () => refreshAfterSave("হিসাব আপডেট হয়েছে।"));
document.querySelectorAll("[data-view]").forEach((el) => el.addEventListener("click", () => showScreen(el.dataset.view)));
window.addEventListener("hashchange", () => { if (state.settings) showScreen(location.hash.slice(1)); });
const today = dateKey();
$("#expense-form").entry_date.value = today;
$("#expense-form").entry_date.max = today;
$("#setup-form").start_date.value = today;
$("#setup-form").start_date.max = today;
$("#history-month").value = today.slice(0, 7);
if (state.token) {
  try {
    saveSession(await api("/api/collections/lenden_owner/auth-refresh", { method: "POST" }));
    await start();
  } catch (error) {
    if (error.status === 401 || error.status === 403) clearSession("সেশনের মেয়াদ শেষ হয়েছে। আবার সাইন ইন করো।");
    else {
      $("#login").hidden = false;
      $("#sign-out").hidden = false;
      flash("হিসাব লোড হয়নি। সংযোগ দেখে আবার চেষ্টা করো।", true);
    }
  }
} else clearSession();

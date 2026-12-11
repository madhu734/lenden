const endpoint = "https://efljudb.duckdns.org";
const sessionKey = "lenden.owner.token";
const settingsId = "currentbaseline";
const categories = {
  food: "Food", transport: "Transport", shopping: "Shopping",
  shoping: "Shopping", extra: "Other", income: "Income",
};
const methods = { Cash: "Cash", Bkash: "bKash", "3rd party": "Third party" };
const currency = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const calendar = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit", day: "2-digit",
});
const $ = (selector, host = document) => host.querySelector(selector);
const state = {
  token: localStorage.getItem(sessionKey), accountId: null, settings: null,
  people: [], transactions: [], expenses: [], balances: new Map(), fileToken: null,
};
const cents = (amount) => Math.round(Number(amount || 0) * 100);
const sum = (rows) => rows.reduce((total, row) => total + cents(row.amount), 0);
const money = (amount) => (amount < 0 ? "−" : "") + "BDT " + currency.format(Math.abs(amount) / 100);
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
  state.accountId = null;
  state.settings = null;
  state.fileToken = null;
  state.people = [];
  state.expenses = [];
  state.transactions = [];
  state.balances.clear();
  for (const id of ["people", "recent", "history"]) $("#" + id).replaceChildren();
  $("#editor").close();
  $("#dialog-body").replaceChildren();
  $("#account-actions").hidden = true;
  $("#account-actions").open = false;
  $("#ledger").hidden = true;
  $("#setup").hidden = true;
  $("#login").hidden = false;
  $("#sign-in-form").password.value = "";
  flash(message);
}
function saveSession(data) {
  localStorage.setItem(sessionKey, data.token);
  state.token = data.token;
  state.accountId = data.record?.id ?? null;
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
const iconPaths = {
  journal: "M5 3h11a2 2 0 0 1 2 2v4M5 3v18h13v-4M3 7h4m-4 5h4m-4 5h4m5-3 7-7 3 3-7 7-4 1z",
  contacts: "M15 21v-2a5 5 0 0 0-5-5H8a5 5 0 0 0-5 5v2m10-14a4 4 0 1 1-8 0 4 4 0 0 1 8 0zm3-3a4 4 0 0 1 0 8m2 3c3 0 4 3 4 5",
  archive: "M4 3v17h17M8 16v-5m5 5V6m5 10V9",
  download: "M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4",
  food: "M4 3v5a3 3 0 0 0 6 0V3M7 3v18m11 0V3c-3 2-4 6-4 10h4",
  transport: "M4 6q0-3 3-3h10q3 0 3 3v12H4zm0 5h16M7 18v3m10-3v3M7 15h1m8 0h1",
  shopping: "M4 8h16l1 13H3zm4 1V7a4 4 0 1 1 8 0v2",
  extra: "M3 4h9l9 9-8 8-10-10zm4 4h.01",
  income: "M19 5 5 19m0-9v9h9",
  Gave: "M5 19 19 5m-9 0h9v9",
  edit: "m4 16 11-11 4 4L8 20l-5 1zm9-9 4 4",
};
function icon(name) {
  const key = name === "Received" ? "income" : name === "shoping" ? "shopping" : name;
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("class", "icon");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", iconPaths[key] || iconPaths.extra);
  svg.append(path);
  return svg;
}
function avatar(person) {
  const host = node("span", (person.name.trim()[0] || "•").toUpperCase(), "avatar");
  if (person.photo && state.fileToken) {
    const photo = node("img");
    photo.alt = "";
    photo.loading = "lazy";
    photo.addEventListener("error", () => photo.remove(), { once: true });
    photo.src = endpoint + "/api/files/" + [person.collectionId, person.id, person.photo].map(encodeURIComponent).join("/") + "?" + new URLSearchParams({ thumb: "80x80", token: state.fileToken });
    host.append(photo);
  }
  return host;
}
function categoryKey(key) { return key === "shoping" ? "shopping" : key; }
function itemEntry({ collection, record }) {
  const tx = collection === "transactions";
  const positive = tx ? record.trx_type === "Received" : record.category === "income";
  const person = tx && state.people.find((item) => item.id === record.people_id);
  const kind = categoryKey(tx ? record.trx_type : record.category);
  const title = tx ? person?.name || "Contact" : categories[kind] || "Other";
  const row = node("li");
  const badge = person ? avatar(person) : node("span", undefined, "badge");
  if (!person) { badge.dataset.kind = kind; badge.append(icon(kind)); }
  const detail = node("div", undefined, "entry-detail");
  detail.append(node("strong", title), node("small", [entryDay(record), tx ? (positive ? "Received" : "Given") : "", tx ? methods[record.method] : "", record.note].filter(Boolean).join(" · ")));
  const edit = button("Edit", () => editEntry(collection, record), "quiet edit");
  edit.setAttribute("aria-label", "Edit " + title + " entry");
  edit.prepend(icon("edit"));
  row.append(badge, detail, node("span", (positive ? "+" : "") + money((positive ? 1 : -1) * cents(record.amount)), positive ? "value credit" : "value"), edit);
  return row;
}
function renderEntries(container, entries) {
  container.replaceChildren(...(entries.length ? entries.map(itemEntry) : [node("li", "No entries yet.", "muted")]));
}
function balanceLabel(value) {
  return value < 0 ? "To collect · " + money(-value) : value > 0 ? "To pay · " + money(value) : "Settled";
}
function renderPeople() {
  const filter = $("#person-search").value.trim().toLocaleLowerCase();
  const list = $("#people");
  const visible = state.people.filter((person) => person.name.toLocaleLowerCase().includes(filter));
  list.replaceChildren(...visible.map((person) => {
    const row = node("li");
    const open = button("", () => openPerson(person), "contact-tile");
    const info = node("span", undefined, "contact-text");
    info.append(node("strong", person.name), node("small", balanceLabel(amountOfPerson(person))));
    const arrow = node("span", "›", "chevron");
    arrow.setAttribute("aria-hidden", "true");
    open.append(avatar(person), info, arrow);
    row.append(open);
    return row;
  }));
  if (!visible.length) list.append(node("li", filter ? "No matching contacts." : "No contacts yet.", "muted"));
}
function updateMonths() {
  const select = $("#history-month");
  const current = dateKey().slice(0, 7);
  const selected = select.value || current;
  const months = new Set([current, selected, ...allEntries().map(({ record }) => entryDay(record).slice(0, 7))]);
  const format = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  select.replaceChildren(...Array.from(months).sort().reverse().map((month) => new Option(format.format(new Date(month + "-01T12:00:00Z")), month)));
  select.value = selected;
}
function renderHistory() {
  const month = $("#history-month").value;
  const kind = $("#history-kind").value;
  const entries = allEntries().filter(({ record }) => entryDay(record).startsWith(month));
  const personal = entries.filter(({ collection }) => collection === "personal_expenses").map(({ record }) => record);
  const spending = personal.filter((record) => record.category !== "income");
  const total = sum(spending);
  $("#history-total").textContent = money(total);
  $("#history-income").textContent = money(sum(personal.filter((record) => record.category === "income")));
  const groups = new Map();
  for (const record of spending) {
    const key = categoryKey(record.category);
    groups.set(key, (groups.get(key) || 0) + cents(record.amount));
  }
  const bars = Array.from(groups).sort((a, b) => b[1] - a[1]).map(([key, amount]) => {
    const row = node("li");
    row.dataset.kind = key;
    const label = node("span", categories[key] || "Other");
    label.prepend(icon(key));
    const track = node("span", undefined, "bar");
    const fill = node("span");
    fill.style.width = (total ? amount / total * 100 : 0) + "%";
    track.append(fill);
    row.append(label, node("strong", money(amount)), track);
    return row;
  });
  $("#breakdown").replaceChildren(...(bars.length ? bars : [node("li", "No spending this month.", "muted")]));
  renderEntries($("#history"), entries.filter(({ collection }) => kind === "all" || collection === (kind === "expense" ? "personal_expenses" : "transactions")));
}
function render() {
  summary();
  renderEntries($("#recent"), allEntries().slice(0, 4));
  renderPeople();
  updateMonths();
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
  $("#account-actions").hidden = false;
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
      if (error.status === 401 || error.status === 403) clearSession("Sign in again.");
      else flash(error.uiMessage || "Something went wrong. Check your connection and try again.", true, dialog);
    }
    finally {
      delete form.dataset.saving;
      buttons.forEach((button) => { button.disabled = false; });
    }
  });
}
async function refreshAfterSave(message) {
  try { await reloadData(); flash(message); }
  catch { flash(message + " Refresh to update the list.", true); }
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
  const save = node("button", "Save", "primary");
  form.append(...fields, save);
  submit(form, onSave, true);
  return form;
}
function openPerson(person) {
  const body = node("div", undefined, "stack");
  const value = amountOfPerson(person);
  const profile = node("div", undefined, "profile");
  profile.append(avatar(person), node("strong", balanceLabel(value)));
  body.append(profile);
  const actions = node("div", undefined, "stack");
  actions.append(
    button(value < 0 ? "Record repayment" : "Money received", () => editEntry("transactions", null, person, "Received"), "primary"),
    button("Money given", () => editEntry("transactions", null, person, "Gave")),
    button("Opening balance", () => openingBalance(person)),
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
  const amount = field("Amount", "amount", "number", Math.abs(current) / 100);
  $("input", amount).min = "0";
  const form = editorForm([selectField("Opening balance", "direction", { receive: "To collect", pay: "To pay" }, current > 0 ? "pay" : "receive"), amount], async ({ direction, amount }) => {
    await api(apiRecords("people", person.id), { method: "PATCH", body: { opening_balance: Number(amount) * (direction === "receive" ? -1 : 1) } });
    $("#editor").close();
    await refreshAfterSave("Opening balance saved.");
  });
  openDialog("Opening balance", form);
}
function editEntry(collection, record, person, direction) {
  const isTransaction = collection === "transactions";
  const amount = field("Amount", "amount", "number", record?.amount ?? "");
  $("input", amount).min = ".01";
  const fields = [amount];
  if (isTransaction) {
    fields.push(selectField("Type", "trx_type", { Received: "Received", Gave: "Given" }, record?.trx_type || direction));
    fields.push(selectField("Method", "method", methods, record?.method || "Cash"));
  } else {
    const choices = { ...categories };
    delete choices.shoping;
    fields.push(selectField("Category", "category", choices, record.category === "shoping" ? "shopping" : record.category));
  }
  fields.push(field("Date", "entry_date", "date", record ? entryDay(record) : dateKey()), field("Note", "note", "text", record?.note || "", false));
  const id = record?.id || newId();
  const form = editorForm(fields, async (values) => {
    const body = { ...values, amount: Number(values.amount), entry_date: storedDate(values.entry_date) };
    if (isTransaction) body.people_id = person?.id || record.people_id;
    if (record) await api(apiRecords(collection, id), { method: "PATCH", body });
    else await createOnce(collection, body, id);
    $("#editor").close();
    await refreshAfterSave(record ? "Changes saved." : "Entry saved.");
  });
  if (record) {
    const remove = button("Delete entry", async () => {
      if (!confirm("Delete this entry? Your balances will be recalculated.")) return;
      remove.disabled = true;
      try {
        await api(apiRecords(collection, id), { method: "DELETE" });
        $("#editor").close();
        await refreshAfterSave("Entry deleted.");
      } catch { flash("Couldn't delete the entry. Try again.", true, true); }
      finally { remove.disabled = false; }
    }, "quiet danger");
    form.append(remove);
  }
  openDialog(record ? "Edit entry" : direction === "Received" ? "Money received" : "Money given", form);
}
submit($("#sign-in-form"), async ({ email, password }) => {
  let data;
  try {
    data = await api("/api/collections/lenden_owner/auth-with-password", {
      method: "POST", token: null, body: { identity: email.trim(), password },
    });
  }
  catch (error) {
    if (error.status === 400 || error.status === 401) {
      throw Object.assign(new Error("Invalid sign-in"), { uiMessage: "Email or password is incorrect." });
    }
    throw error;
  }
  saveSession(data);
  $("#sign-in-form").password.value = "";
  await start();
});
submit($("#setup-form"), async ({ opening_cash, start_date }) => {
  await createOnce("lenden_settings", { opening_cash: Number(opening_cash), start_date: storedDate(start_date) }, settingsId);
  await start();
  flash("Your ledger is ready.");
});
submit($("#expense-form"), async (values) => {
  const form = $("#expense-form");
  form.dataset.entryId ||= newId();
  await createOnce("personal_expenses", { ...values, amount: Number(values.amount), entry_date: storedDate(values.entry_date) }, form.dataset.entryId);
  delete form.dataset.entryId;
  form.amount.value = "";
  form.note.value = "";
  await refreshAfterSave(values.category === "income" ? "Income saved." : "Expense saved.");
  form.amount.focus();
});
$("#expense-categories").addEventListener("change", (event) => {
  $("#save-expense").textContent = event.target.value === "income" ? "Save income" : "Save expense";
});
$("#add-person").addEventListener("click", () => {
  const photo = field("Photo (optional)", "photo", "file", "", false);
  $("input", photo).accept = "image/*";
  const form = editorForm([field("Name", "name"), photo], async () => {
    const data = new FormData(form);
    if (!data.get("photo")?.size) data.delete("photo");
    data.set("name", String(data.get("name")).trim());
    if (!data.get("name")) throw Object.assign(new Error(), { uiMessage: "Enter a name." });
    await api(apiRecords("people"), { method: "POST", body: data });
    $("#editor").close();
    await refreshAfterSave("Contact added.");
  });
  openDialog("Add contact", form);
});
$("#change-password").addEventListener("click", () => {
  if (!state.accountId) return;
  $("#account-actions").open = false;
  const current = field("Current password", "oldPassword", "password");
  const next = field("New password", "password", "password");
  const confirmation = field("Confirm new password", "passwordConfirm", "password");
  $("input", current).autocomplete = "current-password";
  for (const item of [next, confirmation]) {
    $("input", item).autocomplete = "new-password";
    $("input", item).minLength = 12;
  }
  const form = editorForm([current, next, confirmation], async (values) => {
    if (values.password !== values.passwordConfirm) {
      throw Object.assign(new Error("Password mismatch"), { uiMessage: "The new passwords don't match." });
    }
    try {
      await api(apiRecords("lenden_owner", state.accountId), { method: "PATCH", body: values });
    } catch (error) {
      if (error.status === 400) error.uiMessage = "Couldn't change the password. Check your current password and use at least 12 characters for the new one.";
      throw error;
    }
    clearSession("Password updated. Sign in with your new password.");
  });
  openDialog("Change password", form);
});
$("#close-editor").addEventListener("click", () => $("#editor").close());
$("#person-search").addEventListener("input", renderPeople);
$("#history-month").addEventListener("change", renderHistory);
$("#history-kind").addEventListener("change", renderHistory);
$("#reload").addEventListener("click", () => refreshAfterSave("Ledger refreshed."));
document.querySelectorAll("[data-view]").forEach((el) => el.addEventListener("click", () => showScreen(el.dataset.view)));
window.addEventListener("hashchange", () => { if (state.settings) showScreen(location.hash.slice(1)); });
const today = dateKey();
$("#expense-form").entry_date.value = today;
$("#expense-form").entry_date.max = today;
$("#setup-form").start_date.value = today;
$("#setup-form").start_date.max = today;
document.querySelectorAll("[data-icon]").forEach((el) => el.prepend(icon(el.dataset.icon)));
document.querySelectorAll(".pick input").forEach((input) => {
  const chip = input.nextElementSibling;
  chip.dataset.kind = input.value;
  chip.prepend(icon(input.value));
});
if (state.token) {
  try {
    saveSession(await api("/api/collections/lenden_owner/auth-refresh", { method: "POST" }));
    await start();
  } catch (error) {
    if (error.status === 401 || error.status === 403) clearSession("Your session expired. Sign in again.");
    else {
      $("#login").hidden = false;
      $("#account-actions").hidden = false;
      flash("Couldn't load your ledger. Check your connection and try again.", true);
    }
  }
} else clearSession();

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
function itemEntry(entry, edit) {
  const { collection, record } = entry;
  const tx = collection === "transactions";
  const positive = tx ? record.trx_type === "Received" : record.category === "income";
  const name = state.people.find((person) => person.id === record.people_id)?.name;
  const title = tx ? (name || "Balances") + " · " + (positive ? "Received" : "Given") : categories[record.category] || "Other";
  const row = node("li");
  const detail = node("div");
  detail.append(node("strong", title), node("small", [entryDay(record), tx ? methods[record.method] : "", record.note].filter(Boolean).join(" · ")));
  row.append(detail, node("span", (positive ? "+" : "") + money((positive ? 1 : -1) * cents(record.amount)), "value"));
  if (edit) row.append(button("Edit", () => editEntry(collection, record)));
  return row;
}
function renderEntries(container, entries, edit = true) {
  container.replaceChildren(...(entries.length ? entries.map((item) => itemEntry(item, edit)) : [node("li", "No entries yet.", "muted")]));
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
    info.append(node("strong", person.name), node("small", current < 0 ? "Owed to you " + money(-current) : current > 0 ? "You owe " + money(current) : "Settled"));
    label.append(info);
    row.append(label, button("View balance", () => openPerson(person)));
    return row;
  }));
  if (!visible.length) list.append(node("li", filter ? "No matching contacts." : "No contacts yet.", "muted"));
}
function renderHistory() {
  const month = $("#history-month").value;
  const kind = $("#history-kind").value;
  const entries = allEntries().filter(({ collection, record }) => (!month || entryDay(record).startsWith(month)) && (kind === "all" || (kind === "expense" ? collection === "personal_expenses" : collection === "transactions")));
  const spending = entries.filter(({ collection, record }) => collection === "personal_expenses" && record.category !== "income");
  const groups = new Map();
  for (const { record } of spending) {
    const label = categories[record.category] || "Other";
    groups.set(label, (groups.get(label) ?? 0) + cents(record.amount));
  }
  const grouped = Array.from(groups, ([label, amount]) => label + " " + money(amount)).join(" · ");
  $("#history-total").textContent = spending.length ? "Total spending " + money(sum(spending.map(({ record }) => record))) + (grouped ? " · " + grouped : "") : "";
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
  body.append(node("p", value < 0 ? "Owed to you " + money(-value) : value > 0 ? "You owe " + money(value) : "Settled"));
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
  const form = editorForm([selectField("Opening balance", "direction", { receive: "Owed to me", pay: "I owe" }, current > 0 ? "pay" : "receive"), amount], async ({ direction, amount }) => {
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
$("#sign-out").addEventListener("click", () => clearSession("Signed out."));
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
$("#history-month").value = today.slice(0, 7);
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

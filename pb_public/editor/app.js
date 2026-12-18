"use strict";

const $ = (selector) => document.querySelector(selector);
const FIELDS = { word: "Word", meaning: "Meaning", category: "Category", example: "Example", answer: "Answer", moreSentences: "More sentences", informal: "Informal", deleted: "Hidden" };
const ONE_BLANK = /^[^_]*____[^_]*$/;
const MAX_MORE = 9;
const KEY = "wordplay-session";

let session = null;
try { session = JSON.parse(sessionStorage.getItem(KEY)); } catch { /* sign in again */ }
let words = [];
let submissions = [];
let groups = [];
let tab = "words";
let editing = null;

const isApprover = () => session.role === "approver";

// Everything people typed is added as text, never as HTML.
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((child) => child !== null && child !== ""));
  return node;
}

class ApiError extends Error {}

async function api(method, path, body) {
  let response;
  try {
    response = await fetch(`/api/collections/${path}`, {
      method,
      cache: "no-store",
      headers: { ...(body && { "Content-Type": "application/json" }), ...(session && { Authorization: session.token }) },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new ApiError("Can't reach the server. Check your connection and try again.");
  }
  if (response.status === 429) throw new ApiError("Too many tries. Wait a minute, then try again.");
  const data = await response.json().catch(() => ({}));
  if (response.ok) return data;
  if (response.status === 401 && session) {
    signOut();
    throw new ApiError("Please sign in again.");
  }
  const fields = Object.entries(data.data || {}).map(([field, problem]) => `${FIELDS[field] || field}: ${problem.message}`);
  throw new ApiError(fields.join(" ") || data.message || "Something went wrong. Try again.");
}

async function all(path, query) {
  const rows = [];
  for (let page = 1; ; page++) {
    const result = await api("GET", `${path}/records?${new URLSearchParams({ ...query, perPage: 500, page })}`);
    rows.push(...result.items);
    if (page >= result.totalPages) return rows;
  }
}

// --- Session ---

function signOut() {
  session = null;
  words = [];
  submissions = [];
  groups = [];
  $("#toast").textContent = "";
  sessionStorage.removeItem(KEY);
  if ($("#editor").open) $("#editor").close();
  if ($("#group-editor").open) $("#group-editor").close();
  $("#home").hidden = true;
  $("#signin").hidden = false;
}

$("#signout").onclick = signOut;

$("#signin-form").onsubmit = async (event) => {
  event.preventDefault();
  const form = event.target;
  const error = form.querySelector(".error");
  error.textContent = "";
  const button = form.querySelector("button");
  button.disabled = true;
  try {
    const result = await api("POST", "editors/auth-with-password", { identity: form.email.value.trim(), password: form.password.value });
    session = { token: result.token, id: result.record.id, name: result.record.name, role: result.record.role };
    sessionStorage.setItem(KEY, JSON.stringify(session));
    form.reset();
    await start();
  } catch (problem) {
    error.textContent = problem.message === "Failed to authenticate." ? "That email or password isn't right." : problem.message;
  } finally {
    button.disabled = false;
  }
};

async function start() {
  $("#signin").hidden = true;
  $("#home").hidden = false;
  $("#who").textContent = `${session.name}${isApprover() ? " (approver)" : ""}`;
  tab = isApprover() ? "waiting" : "words";
  await refresh();
}

async function refresh() {
  try {
    // A disabled account gets empty lists rather than an error, so ask for a fresh session first.
    const result = await api("POST", "editors/auth-refresh");
    session = { ...session, token: result.token, role: result.record.role };
    sessionStorage.setItem(KEY, JSON.stringify(session));
    [words, submissions, groups] = await Promise.all([
      all("words", { sort: "word" }),
      all("submissions", { sort: "-created" }),
      isApprover() ? all("groups", { sort: "-created" }) : [],
    ]);
    $("#groups-tab").hidden = !isApprover();
    if (tab === "groups" && !isApprover()) tab = "words";
    // Empty until someone adds a second sentence.
    for (const item of [...words, ...submissions]) item.moreSentences = (item.moreSentences || []).filter((more) => more && typeof more.example === "string");
    words.sort((a, b) => a.word.localeCompare(b.word));
    render();
  } catch (problem) {
    toast(problem.message);
  }
}

// --- Lists ---

const pending = () => submissions.filter((item) => item.status === "pending");
const sentences = (item) => [{ example: item.example, answer: item.answer }, ...item.moreSentences]
  .map(({ example, answer }) => example.replace("____", () => answer || item.word.toLowerCase()));
const button = (label, onclick, className = "") => el("button", { type: "button", onclick, className }, label);
const tag = (text) => el("span", { className: "tag" }, text);

function wordRow(word) {
  const waiting = pending().some((item) => item.target === word.id);
  return el("li", {},
    el("div", {}, el("span", { className: "title" }, word.word), tag(word.category),
      word.informal ? tag("Informal") : null, word.deleted ? tag("Hidden") : null, waiting ? tag("Change waiting") : null),
    el("p", {}, word.meaning),
    ...sentences(word).map((text) => el("p", { className: "note" }, text)),
    waiting ? null : el("div", { className: "actions" },
      button(word.deleted ? "Show again" : "Hide", () => toggleHidden(word), "quiet"),
      button("Edit", () => openEditor(word, null))));
}

const lines = (value) => value.map(({ example, answer }) => answer ? `${example} (answer: ${answer})` : example);

// One line per sentence, so a reviewer sees which were added and which were taken away.
function sentenceChanges(before, after) {
  const [old, now] = [lines(before), lines(after)];
  return [...old.filter((line) => !now.includes(line)).map((line) => el("div", {}, el("del", {}, line))),
    ...now.map((line) => el("div", {}, old.includes(line) ? line : el("ins", {}, line)))];
}

const same = (a, b) => Array.isArray(a) ? JSON.stringify(lines(a)) === JSON.stringify(lines(b)) : a === b;
const isEmpty = (value) => Array.isArray(value) ? !value.length : !value;
const show = (value) => value === true ? "Yes" : value === false ? "No" : value || "(empty)";

function submissionRow(item) {
  const live = item.status === "pending" && item.target ? words.find((word) => word.id === item.target) : null;
  const kind = !item.target || (item.status !== "pending" && !live) ? "" : item.deleted ? "Hide" : "Change";
  const details = el("dl");
  for (const [field, label] of Object.entries(FIELDS)) {
    const changed = live && !same(live[field], item[field]);
    if (live ? !changed : isEmpty(item[field])) continue;
    if (field === "moreSentences") {
      details.append(el("dt", {}, label), el("dd", {}, ...(live ? sentenceChanges(live[field], item[field]) : lines(item[field]).map((line) => el("div", {}, line)))));
      continue;
    }
    details.append(el("dt", {}, label),
      changed ? el("dd", {}, el("del", {}, show(live[field])), " ", el("ins", {}, show(item[field]))) : el("dd", {}, show(item[field])));
  }
  const mine = item.submittedBy === session.id;
  const actions = el("div", { className: "actions" });
  if (item.status === "pending") {
    if (mine || isApprover()) actions.append(button("Edit", () => openEditor(item, item), "quiet"));
    if (isApprover()) {
      actions.append(button("Reject", (event) => decide(event.target, item, "rejected"), "quiet danger"),
        button("Approve", (event) => decide(event.target, item, "approved"), "primary"));
    }
  }
  const status = { pending: kind || "New", approved: "Approved", rejected: "Rejected" }[item.status];
  const when = new Date(item.status === "pending" ? item.created : item.updated).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
  return el("li", {},
    el("div", {}, el("span", { className: "title" }, item.word), tag(status)),
    details,
    el("p", { className: "note" }, `By ${item.submittedByName}${item.reviewedByName ? `, decided by ${item.reviewedByName}` : ""}, ${when}`),
    actions.childElementCount ? actions : null);
}

// --- Groups ---

const categoryNames = () => [...new Set(words.filter((word) => !word.deleted).map((word) => word.category))].sort();
const wordCount = (names) => words.filter((word) => !word.deleted && names.includes(word.category)).length;

function groupRow(group) {
  const names = group.categories || [];
  return el("li", {},
    el("div", {}, el("span", { className: "title" }, group.name), tag(group.active ? "On" : "Off")),
    el("p", {}, names.length ? names.join(", ") : "No categories yet"),
    el("p", { className: "note" }, `${wordCount(names)} words for learners`),
    el("div", { className: "actions" },
      button(group.active ? "Switch off" : "Switch on", () => setGroupActive(group), "quiet"),
      button("Edit", () => openGroup(group))));
}

let editingGroup = null;
const groupForm = $("#group-form");
const groupError = groupForm.querySelector(".error");

async function openGroup(group) {
  editingGroup = group;
  groupForm.reset();
  groupError.textContent = "";
  const chosen = group ? group.categories || [] : [];
  // Keep categories a group still has even if no word uses them right now.
  const names = [...new Set([...categoryNames(), ...chosen])].sort();
  $("#group-categories").replaceChildren(...names.map((name) =>
    el("label", { className: "check" }, el("input", { type: "checkbox", value: name, checked: chosen.includes(name) }),
      ` ${name} (${wordCount([name])})`)));
  groupForm.name.value = group ? group.name : "";
  groupForm.name.disabled = !!group;
  groupForm.active.checked = group ? group.active : true;
  groupForm.querySelector("h2").textContent = group ? `Edit ${group.name}` : "New group";
  $("#name-hint").textContent = group ? "Learners have typed this name, so it can't change." : "";
  $("#group-editor").showModal();
  if (group) return;
  groupForm.name.focus();
  try {
    const { name } = await api("GET", "../wordplay/next-group-name");
    groupForm.name.placeholder = name;
    $("#name-hint").textContent = `Leave empty to use ${name}. Learners type this name in the app.`;
  } catch {
    $("#name-hint").textContent = "Leave empty for an automatic name. Learners type this name in the app.";
  }
}

groupForm.onsubmit = async (event) => {
  event.preventDefault();
  const categories = [...$("#group-categories").querySelectorAll("input:checked")].map((box) => box.value);
  const body = { categories, active: groupForm.active.checked };
  $("#group-save").disabled = true;
  try {
    if (editingGroup) {
      await api("PATCH", `groups/records/${editingGroup.id}`, body);
      toast(`Saved. Learners in ${editingGroup.name} get the change the next time they open the app.`);
    } else {
      const created = await api("POST", "groups/records", { ...body, name: groupForm.name.value.trim().toLowerCase() });
      toast(`Group ${created.name} is ready. Learners type ${created.name} in the app.`);
    }
    $("#group-editor").close();
    refresh();
  } catch (failure) {
    groupError.textContent = failure.message;
  } finally {
    $("#group-save").disabled = false;
  }
};
$("#group-cancel").onclick = () => $("#group-editor").close();

async function setGroupActive(group) {
  const question = group.active
    ? `Switch ${group.name} off? Learners in it will be asked for another group the next time they open the app.`
    : `Switch ${group.name} on again?`;
  if (!confirm(question)) return;
  try {
    await api("PATCH", `groups/records/${group.id}`, { categories: group.categories || [], active: !group.active });
    toast(group.active ? `${group.name} is off.` : `${group.name} is on.`);
  } catch (problem) {
    toast(problem.message);
  }
  refresh();
}

function render() {
  document.querySelectorAll("[data-tab]").forEach((node) => {
    if (node.dataset.tab === tab) node.setAttribute("aria-current", "page"); else node.removeAttribute("aria-current");
  });
  const waiting = pending();
  $("#waiting-count").textContent = waiting.length ? `(${waiting.length})` : "";
  const query = $("#search").value.trim().toLowerCase();
  const source = { words, groups, waiting, decided: submissions.filter((item) => item.status !== "pending").sort((a, b) => b.updated.localeCompare(a.updated)) }[tab];
  const searchable = (item) => tab === "groups" ? [item.name, ...(item.categories || [])] : [item.word, item.meaning, item.category];
  const rows = source.filter((item) => searchable(item).some((text) => text.toLowerCase().includes(query)));
  $("#add").textContent = tab === "groups" ? "New group" : "Add word";
  $("#search").placeholder = tab === "groups" ? "Search groups or categories" : "Search words, meanings or categories";
  const shown = rows.slice(0, 200);
  $("#list").replaceChildren(...shown.map({ words: wordRow, groups: groupRow }[tab] || submissionRow));
  $("#summary").textContent = !source.length ? { words: "No words yet.", groups: "No groups yet. Use New group to make one.", waiting: "Nothing is waiting for approval.", decided: "Nothing has been decided yet." }[tab]
    : !rows.length ? "Nothing matches your search."
    : rows.length > shown.length ? `Showing the first ${shown.length} of ${rows.length}. Search to narrow it down.`
    : `${rows.length} ${rows.length === 1 ? "entry" : "entries"}`;
}

document.querySelectorAll("[data-tab]").forEach((node) => {
  node.onclick = () => { tab = node.dataset.tab; render(); refresh(); };
});
$("#search").oninput = render;

// --- Changes ---

const content = (item) => Object.fromEntries(Object.keys(FIELDS).map((field) => [field, item[field]]));
const sentMessage = () => isApprover() ? "Saved. It's live for learners now." : "Sent for approval.";

async function toggleHidden(word) {
  const question = word.deleted ? `Show "${word.word}" to learners again?` : `Hide "${word.word}" from learners? It can be shown again later.`;
  if (!confirm(question)) return;
  try {
    await api("POST", "submissions/records", { ...content(word), target: word.id, deleted: !word.deleted, status: isApprover() ? "approved" : "pending" });
    toast(sentMessage());
  } catch (problem) {
    toast(problem.message);
  }
  refresh();
}

async function decide(control, item, status) {
  control.disabled = true;
  try {
    // Send back what was on screen, so a last-second edit can't be approved unseen.
    await api("PATCH", `submissions/records/${item.id}`, { ...content(item), status });
    toast(status === "approved" ? `"${item.word}" is live for learners now.` : `"${item.word}" was rejected.`);
  } catch (problem) {
    toast(problem.message);
  }
  refresh();
}

const form = $("#word-form");
const formError = form.querySelector(".error");

// --- Categories ---

const NEW_CATEGORY = "\u0000new";
const allCategories = () => [...new Set(words.map((word) => word.category))].sort((a, b) => a.localeCompare(b));
// "weather" files under an existing "Weather" rather than starting a second category.
const sameCategory = (name) => allCategories().find((existing) => existing.toLowerCase() === name.toLowerCase()) || name;

function fillCategories(current) {
  const names = allCategories();
  if (current && !names.includes(current)) names.push(current);
  form.categoryChoice.replaceChildren(
    el("option", { value: "", disabled: true }, "Choose a category"),
    ...names.map((name) => el("option", { value: name }, name)),
    el("option", { value: NEW_CATEGORY }, "New category…"));
  form.categoryChoice.value = current || "";
  form.category.value = current || "";
  $("#new-category").hidden = true;
}

form.categoryChoice.onchange = () => {
  const adding = form.categoryChoice.value === NEW_CATEGORY;
  $("#new-category").hidden = !adding;
  form.category.value = adding ? "" : form.categoryChoice.value;
  if (adding) form.category.focus();
  preview();
};

function openEditor(item, submission) {
  editing = { target: submission ? submission.target : item ? item.id : "", submission, deleted: item ? item.deleted : false };
  form.reset();
  formError.textContent = "";
  for (const field of ["word", "meaning", "example", "answer"]) form[field].value = item ? item[field] : "";
  fillCategories(item ? item.category : "");
  $("#more").replaceChildren();
  for (const sentence of item ? item.moreSentences : []) addSentence(sentence);
  $("#add-sentence").disabled = $("#more").childElementCount >= MAX_MORE;
  form.informal.checked = !!item && item.informal;
  form.querySelector("h2").textContent = item ? `Edit "${item.word}"` : "Add a word";
  $("#save").textContent = submission ? "Save changes" : isApprover() ? "Publish" : "Send for approval";
  preview();
  $("#editor").showModal();
  form.word.focus();
}

const clean = (input) => input.value.trim().replace(/\s+/g, " ");

function addSentence({ example, answer }) {
  const text = el("textarea", { maxLength: 512, rows: 2, value: example });
  const fill = el("input", { maxLength: 128, autocomplete: "off", value: answer });
  const row = el("div", { className: "sentence" },
    el("label", {}, "Sentence", text),
    el("label", {}, "Answer, only if it differs from the word", fill),
    el("div", { className: "actions" },
      button("Insert blank", () => insertBlank(text), "quiet"),
      button("Remove", () => {
        row.remove();
        $("#add-sentence").disabled = false;
        $("#add-sentence").focus();
        preview();
      }, "quiet danger")));
  $("#more").append(row);
  return text;
}

const sentenceRows = () => [...$("#more").children].map((row) => ({ text: row.querySelector("textarea"), answer: row.querySelector("input") }));

function entered() {
  const value = Object.fromEntries(["word", "meaning", "category", "example", "answer"].map((field) => [field, clean(form[field])]));
  value.category = sameCategory(value.category);
  // Rows left completely empty are simply not sent.
  const moreSentences = sentenceRows().map((row) => ({ example: clean(row.text), answer: clean(row.answer) })).filter((row) => row.example || row.answer);
  return { ...value, moreSentences, informal: form.informal.checked, deleted: editing.deleted };
}

function problemWith(value) {
  const missing = ["word", "meaning", "category", "example"].find((field) => !value[field]);
  if (missing === "category") {
    return $("#new-category").hidden ? [form.categoryChoice, "Choose a category."] : [form.category, "Type a name for the new category."];
  }
  if (missing) return [form[missing], `${FIELDS[missing]} is empty.`];
  const oneBlank = "The sentence needs exactly one blank, written as ____ (four underscores).";
  if (!ONE_BLANK.test(value.example)) return [form.example, oneBlank];
  const seen = [value.example.toLowerCase()];
  for (const row of sentenceRows()) {
    const example = clean(row.text).toLowerCase();
    if (!example && !clean(row.answer)) continue;
    if (!ONE_BLANK.test(example)) return [row.text, oneBlank];
    if (seen.includes(example)) return [row.text, "This sentence is already there."];
    seen.push(example);
  }
  return null;
}

function preview() {
  const value = entered();
  $("#preview").textContent = value.word && [value, ...value.moreSentences].every((item) => ONE_BLANK.test(item.example))
    ? `Reads as: ${sentences(value).join("\n")}` : "";
}

form.oninput = preview;
$("#add").onclick = () => tab === "groups" ? openGroup(null) : openEditor(null, null);
$("#cancel").onclick = () => $("#editor").close();
$("#add-sentence").onclick = () => {
  addSentence({ example: "", answer: "" }).focus();
  $("#add-sentence").disabled = $("#more").childElementCount >= MAX_MORE;
  preview();
};
$("#blank").onclick = () => insertBlank(form.example);

function insertBlank(box) {
  box.setRangeText("____", box.selectionStart, box.selectionEnd, "end");
  box.focus();
  preview();
}

form.onsubmit = async (event) => {
  event.preventDefault();
  const value = entered();
  const problem = problemWith(value);
  if (problem) {
    formError.textContent = problem[1];
    problem[0].focus();
    return;
  }
  formError.textContent = "";
  $("#save").disabled = true;
  try {
    if (editing.submission) {
      await api("PATCH", `submissions/records/${editing.submission.id}`, value);
      toast("Saved. It's still waiting for approval.");
    } else {
      await api("POST", "submissions/records", { ...value, target: editing.target, status: isApprover() ? "approved" : "pending" });
      const fresh = !allCategories().includes(value.category);
      toast(fresh && isApprover()
        ? `Saved. "${value.category}" is a new category: tick it for a group on the Groups tab so learners see it.`
        : sentMessage());
    }
    $("#editor").close();
    refresh();
  } catch (failure) {
    formError.textContent = failure.message;
  } finally {
    $("#save").disabled = false;
  }
};

let toastTimer;
function toast(message) {
  $("#toast").textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $("#toast").textContent = ""; }, 5000);
}

if (session) start(); else signOut();

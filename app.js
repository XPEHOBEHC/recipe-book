import { openBook, listRecipes, newId, changeRecipe, mergeRecipes, parseBackup } from "./store.js";

const $ = id => document.getElementById(id);
const form = $("form");
const sample = {
  title: "Сливочная паста с шампиньонами", category: "Паста",
  ingredients: ["Макароны — 200 г", "Шампиньоны — 250 г", "Сливки 10% — 150 мл", "Масло — 5 г", "Вода — 2 л", "Соль — по вкусу"],
  steps: ["На Siemens поставь кастрюлю с водой на 3. Пока вода греется, нарежь шампиньоны пластинками.",
    "Посоли кипящую воду, засыпь макароны и перемешай. Убавь до 2 и поддерживай кипение. Вари по времени на упаковке.",
    "Разогрей сковороду с маслом на 2,5. Обжарь грибы 7–9 минут, помешивая, пока жидкость не испарится.",
    "Убавь нагрев до 1, влей сливки и прогрей 2 минуты. Добавь макароны и пару ложек воды от варки, перемешай и поставь регуляторы на 0."]
};
let recipes = [], selected = "Все", current = null, editing = null, busy = false;
let routeToken = 0;
let stopCookingScreen = null;
const fold = value => value.toLocaleLowerCase("ru").replaceAll("ё", "е").trim();
const sortTitle = (a, b) => a.localeCompare(b, "ru");
const element = (tag, cls, content) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (content !== undefined) node.textContent = content;
  return node;
};
function notice(message = "") {
  $("notice").textContent = message;
  $("notice").hidden = !message;
}
function report(error) { notice(error.message || "Не удалось выполнить операцию."); }
function show(id) {
  for (const section of document.querySelectorAll("main > section")) section.hidden = section.id !== id;
  const heading = $(id).querySelector("h1");
  document.title = heading.textContent + " · Книга рецептов";
  window.scrollTo(0, 0);
  heading.focus({preventScroll:true});
}
function categories() {
  return [...new Set(["Курица", "Паста", ...recipes.map(r => r.category).filter(c => c && c !== "Все")])].sort(sortTitle);
}
function catalog() {
  if (selected !== "Все" && !categories().includes(selected)) selected = "Все";
  $("filters").replaceChildren(...["Все", ...categories()].map(cat => {
    const button = element("button", "chip", cat);
    button.setAttribute("aria-pressed", String(cat === selected));
    button.onclick = () => { selected = cat; catalog(); $("filters").querySelector('[aria-pressed="true"]').focus(); };
    return button;
  }));
  const words = fold($("query").value).split(/\s+/).filter(Boolean);
  const items = recipes.filter(r => (selected === "Все" || r.category === selected)
    && words.every(word => fold([r.title, ...r.ingredients].join(" ")).includes(word))).sort((a,b) => sortTitle(a.title, b.title));
  $("count").textContent = items.length + " из " + recipes.length;
  const cards = $("cards");
  cards.replaceChildren();
  for (const r of items) {
    const card = element("a", "card");
    card.href = "#recipe/" + encodeURIComponent(r.id);
    card.append(element("span", "category", r.category || "Без категории"), element("h3", "", r.title),
      element("p", "summary", r.ingredients.slice(0, 3).join(" · ")), element("span", "open", "Открыть рецепт →"));
    cards.append(card);
  }
  if (items.length) return;
  const empty = element("div", "empty");
  if (recipes.length || selected !== "Все" || words.length) {
    empty.append(element("h3", "", "Ничего не нашлось"), element("p", "", "Попробуй другое слово или сбрось фильтры."));
    const reset = element("button", "secondary", "Сбросить фильтры");
    reset.onclick = () => { selected = "Все"; $("query").value = ""; catalog(); $("query").focus(); };
    empty.append(reset);
  } else {
    const cover = element("div", "cover");
    cover.setAttribute("aria-hidden", "true");
    cover.append(element("span", "cover-title", "Книга"), element("i", "", "рецептов"), element("span", "cover-mark", "✳"));
    const intro = element("div", "intro");
    const example = element("a", "text-link", "Открыть пример с пастой →");
    example.href = "#example";
    intro.append(element("h3", "", "Твой первый рецепт"), element("p", "", "Запиши своё блюдо или начни с готового примера."), example);
    empty.append(cover, intro);
  }
  cards.append(empty);
}
function showEditor(recipe, isSample = false) {
  editing = isSample ? null : recipe;
  form.reset();
  for (const name of ["title","category","ingredients","steps"]) {
    const value = recipe?.[name] || "";
    form.elements[name].value = Array.isArray(value) ? value.join("\n") : value;
    form.elements[name].setCustomValidity("");
  }
  $("category-list").replaceChildren(...categories().map(cat => {
    const option = element("option"); option.value = cat; return option;
  }));
  $("editor-title").textContent = editing ? "Правка рецепта" : isSample ? "Пример рецепта" : "Новый рецепт";
  $("cancel").href = editing ? "#recipe/" + encodeURIComponent(editing.id) : "#catalog";
  $("cancel").textContent = editing ? "← К рецепту" : "← Мои рецепты";
  show("editor");
}
function setupCookingScreen() {
  const button = $("cook-wake"), status = $("cook-wake-status");
  const supported = typeof navigator.wakeLock?.request === "function";
  const hash = location.hash;
  let wanted = false, disposed = false, pending = false, lock = null;
  let pageActive = true;
  button.disabled = !supported;
  button.setAttribute("aria-pressed", "false");
  status.textContent = supported ? "" : "На этом устройстве переключатель недоступен.";

  const visible = () => !disposed && pageActive && location.hash === hash && document.visibilityState === "visible";
  function release() {
    const previous = lock;
    lock = null;
    if (previous && !previous.released) previous.release().catch(() => {});
  }
  function turnOff(message = "") {
    wanted = false;
    release();
    button.setAttribute("aria-pressed", "false");
    status.textContent = message;
  }
  async function acquire() {
    if (!wanted || !visible() || pending || lock) return;
    pending = true;
    try {
      const next = await navigator.wakeLock.request("screen");
      if (!wanted || !visible()) {
        await next.release().catch(() => {});
        return;
      }
      if (next.released) {
        turnOff("Экран может погаснуть. Попробуй включить ещё раз.");
        return;
      }
      lock = next;
      status.textContent = "Включено до выхода из режима «Готовлю».";
      next.addEventListener("release", () => {
        if (lock !== next) return;
        lock = null;
        if (visible()) turnOff("Экран может погаснуть. Попробуй включить ещё раз.");
      }, {once: true});
    } catch {
      if (wanted && visible()) turnOff("Не удалось оставить экран включённым.");
    } finally {
      pending = false;
    }
  }
  function refresh() {
    if (visible()) acquire();
    else {
      release();
      if (wanted) status.textContent = "Включится при возвращении к рецепту.";
    }
  }
  function onPageHide() { pageActive = false; refresh(); }
  function onPageShow() { pageActive = true; refresh(); }
  button.onclick = () => {
    if (wanted) return turnOff();
    wanted = true;
    button.setAttribute("aria-pressed", "true");
    status.textContent = "Включаю…";
    acquire();
  };
  document.addEventListener("visibilitychange", refresh);
  window.addEventListener("pagehide", onPageHide);
  window.addEventListener("pageshow", onPageShow);
  return () => {
    disposed = true;
    document.removeEventListener("visibilitychange", refresh);
    window.removeEventListener("pagehide", onPageHide);
    window.removeEventListener("pageshow", onPageShow);
    button.onclick = null;
    turnOff();
  };
}
function openCooking(recipe) {
  const key = "cooking:" + new URL(".", document.baseURI).pathname + ":" + recipe.id;
  let step = 0;
  let checked = [];
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (saved?.revision === recipe.revision && Number.isInteger(saved.step)
        && saved.step >= 0 && saved.step <= recipe.steps.length && Array.isArray(saved.checked)) {
      step = saved.step;
      checked = [...new Set(saved.checked.filter(i => Number.isInteger(i) && i >= 0 && i < recipe.ingredients.length))];
    }
  } catch { /* An unavailable or stale session starts at the checklist. */ }
  function save() {
    try { localStorage.setItem(key, JSON.stringify({revision: recipe.revision, step, checked})); }
    catch { notice("Прогресс доступен только пока эта страница открыта."); }
  }
  const back = $("cook-exit");
  back.href = "#recipe/" + encodeURIComponent(recipe.id);
  $("cook-title").textContent = recipe.title;
  $("cook-list").replaceChildren(...recipe.ingredients.map((ingredient, index) => {
    const label = element("label", "cook-item");
    const box = element("input");
    box.type = "checkbox";
    box.checked = checked.includes(index);
    box.onchange = () => {
      checked = checked.filter(i => i !== index);
      if (box.checked) checked.push(index);
      save();
    };
    label.append(box, element("span", "", ingredient));
    return label;
  }));
  function render() {
    $("cook-position").textContent = step ? "Шаг " + step + " из " + recipe.steps.length : "Подготовь ингредиенты";
    $("cook-list").hidden = step !== 0;
    $("cook-text").hidden = step === 0;
    $("cook-text").textContent = recipe.steps[step - 1] || "";
    $("cook-prev").hidden = step === 0;
    $("cook-next").textContent = !step ? "Начать готовить" : step === recipe.steps.length ? "Завершить" : "Дальше";
  }
  function move(delta) {
    step += delta;
    save(); render();
    $("cook-position").focus();
  }
  $("cook-prev").onclick = () => move(-1);
  $("cook-next").onclick = () => {
    if (step < recipe.steps.length) return move(1);
    step = 0; checked = []; save();
    location.hash = back.hash;
    notice("Готово! Приятного аппетита.");
  };
  render(); show("cooking");
  stopCookingScreen = setupCookingScreen();
}

async function route() {
  const token = ++routeToken;
  stopCookingScreen?.();
  stopCookingScreen = null;
  const list = await listRecipes();
  if (token !== routeToken) return;
  recipes = list;
  const [page, encoded] = location.hash.slice(1).split("/");
  current = encoded ? recipes.find(r => encodeURIComponent(r.id) === encoded) : null;
  if (page === "backup") return show("backup");
  if (page === "new" || page === "example") return showEditor(page === "example" ? sample : null, page === "example");
  if (current && page === "cook") return openCooking(current);
  if (current && page === "edit") return showEditor(current);
  if (current && page === "recipe") {
    $("detail-title").textContent = current.title;
    $("detail-category").textContent = current.category || "Без категории";
    $("detail-ingredients").replaceChildren(...current.ingredients.map(s => element("li", "", s)));
    $("detail-steps").replaceChildren(...current.steps.map(s => element("li", "", s)));
    $("cook-start").href = "#cook/" + encoded;
    $("edit").href = "#edit/" + encoded;
    return show("detail");
  }
  if (encoded) notice("Этот рецепт уже удалён или ссылка устарела.");
  catalog(); show("catalog");
}
async function run(action) {
  if (busy) return;
  busy = true;
  try { await action(); } catch (error) { report(error); } finally { busy = false; }
}
const lines = value => value.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
form.oninput = event => event.target.setCustomValidity("");
form.onsubmit = event => {
  event.preventDefault();
  run(async () => {
    for (const field of ["title","ingredients","steps"]) {
      if (!form.elements[field].value.trim()) {
        form.elements[field].setCustomValidity("Заполни это поле.");
        form.elements[field].reportValidity(); return;
      }
    }
    const data = new FormData(form);
    const recipe = { id: editing?.id || newId(), title: data.get("title").trim(), category: data.get("category").trim(),
      ingredients: lines(data.get("ingredients")), steps: lines(data.get("steps")) };
    await changeRecipe(recipe, editing?.revision ?? null);
    selected = "Все"; $("query").value = "";
    location.hash = "recipe/" + encodeURIComponent(recipe.id);
    notice("Рецепт сохранён.");
  });
};
$("erase").onclick = () => run(async () => {
  if (!current || !confirm("Удалить «" + current.title + "» из книги?")) return;
  await changeRecipe(current, current.revision, true);
  location.hash = "catalog"; notice("Рецепт удалён.");
});
$("query").oninput = catalog;
$("export").onclick = () => run(async () => {
  const payload = {app:"moya-kniga-receptov", version:1, recipes: await listRecipes()};
  const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], {type:"application/json"}));
  const link = element("a"); link.href = url; link.download = "recipes-" + new Date().toISOString().slice(0,10) + ".json";
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000); notice("Файл копии подготовлен.");
});
$("import").onclick = () => $("file").click();
$("file").onchange = () => run(async () => {
  const file = $("file").files[0]; $("file").value = "";
  if (!file) return;
  const entries = parseBackup(await file.text());
  const added = await mergeRecipes(entries);
  notice("Добавлено рецептов: " + added + ". Уже в книге: " + (entries.length - added) + ".");
});
async function start() {
  await openBook(); await route();
  window.addEventListener("hashchange", () => route().catch(report));
  document.addEventListener("click", event => { if (event.target.closest("a[href^='#']")) notice(); });
  if (!("serviceWorker" in navigator)) { $("offline").textContent = "Для офлайн-режима нужен HTTPS или localhost."; return; }
  $("offline").textContent = "Сохраняем книгу для работы офлайн…";
  try {
    const registration = await navigator.serviceWorker.register("./sw.js");
    const installing = registration.installing;
    installing?.addEventListener("statechange", () => {
      if (installing.state === "redundant" && !registration.active) $("offline").textContent = "Офлайн-версия не загрузилась. Обнови страницу с интернетом.";
    });
    await navigator.serviceWorker.ready;
    $("offline").textContent = "Книга доступна офлайн";
  } catch { $("offline").textContent = "Не удалось подготовить офлайн-режим. Обнови страницу с интернетом."; }
}
start().catch(error => { report(error); $("offline").textContent = "Не удалось открыть хранилище рецептов."; });

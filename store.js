const STORE = "recipes";
const dbName = "cookbook:" + new URL(".", document.baseURI).pathname;
let database;
export const newId = () => crypto.randomUUID();

export function openBook() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("Закрой другие вкладки книги и обнови страницу."));
    req.onsuccess = () => {
      database = req.result;
      database.onversionchange = () => database.close();
      resolve();
    };
  });
}
function transaction(mode, run) {
  return new Promise((resolve, reject) => {
    const tx = database.transaction(STORE, mode);
    let result, failure;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(failure || tx.error || new Error("Запись прервана."));
    const fail = error => { failure = error; tx.abort(); };
    run(tx.objectStore(STORE), value => { result = value; }, fail);
  });
}
export function listRecipes() {
  return transaction("readonly", (store, done) => {
    const read = store.getAll();
    read.onsuccess = () => done(read.result);
  });
}
export function changeRecipe(recipe, previous, remove = false) {
  return transaction("readwrite", (store, done, fail) => {
    const read = store.get(recipe.id);
    read.onsuccess = () => {
      if ((read.result?.revision ?? null) !== previous) {
        fail(new Error("Рецепт уже изменён в другой вкладке. Открой его заново."));
        return;
      }
      if (remove) store.delete(recipe.id);
      else store.put({ ...recipe, revision: newId() });
    };
  });
}

const hasText = value => typeof value === "string" && value.trim().length > 0;
const linesValid = lines => Array.isArray(lines) && lines.length > 0 && lines.every(hasText);
export function parseBackup(text) {
  let payload;
  try { payload = JSON.parse(text); } catch { throw new Error("В файле нет корректного JSON."); }
  if (payload?.app !== "moya-kniga-receptov" || payload.version !== 1 || !Array.isArray(payload.recipes)) {
    throw new Error("Ожидается резервная копия этой книги версии 1.");
  }
  const ids = new Set();
  return payload.recipes.map(r => {
    if (!r || !hasText(r.id) || ids.has(r.id) || !hasText(r.title) || typeof r.category !== "string"
        || !linesValid(r.ingredients) || !linesValid(r.steps)) {
      throw new Error("В копии повреждён рецепт или повторяется его идентификатор.");
    }
    ids.add(r.id);
    return { id: r.id, title: r.title.trim(), category: r.category.trim(), ingredients: r.ingredients, steps: r.steps };
  });
}
export function mergeRecipes(recipes) {
  return transaction("readwrite", (store, done) => {
    let count = 0;
    done(count);
    for (const recipe of recipes) {
      const read = store.getKey(recipe.id);
      read.onsuccess = () => {
        if (read.result === undefined) {
          store.add({ ...recipe, revision: newId() });
          done(++count);
        }
      };
    }
  });
}

"use strict";
const $ = (s) => document.querySelector(s);
const endpoint = window.BEAUTY_SCOUT_BOOKING.endpoint;
const labels = {
  phone: "Телефон",
  telegram: "Telegram",
  vk: "ВКонтакте",
  instagram: "Instagram",
  max: "MAX",
};
const states = { new: "Новая", active: "В работе", booked: "Записана" };
const escapeHTML = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
function readSetting(key, tab = false) {
  try {
    return (tab ? sessionStorage : localStorage).getItem(key);
  } catch {
    return null;
  }
}
function setSession(value) {
  try {
    if (value) sessionStorage.setItem("bs-session", value);
    else sessionStorage.removeItem("bs-session");
  } catch {}
}
let clockOffset = 0,
  loaded = false;
let token = readSetting("bs-session", true),
  page = "stats",
  rows = [],
  generation = 0;
function reset() {
  ++generation;
  setSession(null);
  if (token && typeof token !== "string")
    trustedDevice.forget().catch(() => {});
  token = null;
  rows = [];
  loaded = false;
  $("#entry").hidden = false;
  $("#login").hidden = false;
  $("#checking").hidden = true;
  $("#app").hidden = true;
  for (const id of ["list", "recent", "metrics", "albums", "error"])
    $("#" + id).replaceChildren();
  $("#search").value = "";
  $("#upload").reset();
  $("#login").reset();
  $("#blocks").replaceChildren();
  $("#albums").replaceChildren();
  $("#preview").close();
}
async function api(action, fields = {}, retry = true) {
  const current = token;
  const body = JSON.stringify({ action, ...fields });
  const signature = current
    ? await trustedDevice.sign(current, body, clockOffset)
    : null;
  const control = new AbortController();
  const timer = setTimeout(
    () => control.abort(),
    ["login", "session", "inbox"].includes(action) ? 7500 : 25000,
  );
  let r;
  try {
    r = await fetch(endpoint, {
      method: "POST",
      credentials: "omit",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        ...(current ? { "X-Session": signature } : {}),
      },
      body,
      signal: control.signal,
    });
  } catch (e) {
    if (retry && current === token && ["session", "inbox"].includes(action))
      return api(action, fields, false);
    throw Error("Нет ответа от сервера. Проверьте интернет и повторите.");
  } finally {
    clearTimeout(timer);
  }
  if (r.status === 409)
    throw Error("Раздел изменился. Обновите страницу и повторите.");
  if (r.status === 401) {
    if (current !== token) throw Error("Сессия изменена.");
    if (current?.device && retry) {
      const answer = await r.json().catch(() => ({}));
      if (answer.serverTime) {
        clockOffset = answer.serverTime - Math.floor(Date.now() / 1000);
        return api(action, fields, false);
      }
    }
    if (current) reset();
    throw Error(
      current ? "Сессия истекла. Войдите снова." : "Проверьте логин и пароль.",
    );
  }
  if (r.status === 429)
    throw Error("Много попыток. Попробуйте через 10 минут.");
  if (r.status === 503 && action === "report")
    throw Error("Для Метрики нужен токен чтения на сервере.");
  if (
    r.status >= 500 &&
    retry &&
    current === token &&
    ["session", "inbox"].includes(action)
  )
    return api(action, fields, false);
  if (!r.ok) throw Error("Сервис недоступен. Повторите позже.");
  const result = await r.json();
  if (current !== token && action !== "logout") throw Error("Сессия изменена.");
  if (!result.ok) throw Error("Запрос отклонён.");
  return result;
}
function error(e) {
  $(token ? "#error" : "#login small").textContent =
    e instanceof TypeError ? "Проверьте подключение и повторите." : e.message;
}
$("#login").onsubmit = async (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  $("form small").textContent = "";
  $("#login button").disabled = true;
  $("#login button").textContent = "Входим…";
  $("#retryLogin").hidden = true;
  try {
    const remember = $("#remember").checked && !!window.crypto?.subtle;
    form.elements.login.value = form.elements.login.value.trim();
    const credentials = {
      ...Object.fromEntries(new FormData(form)),
      remember,
    };
    let data = await api("login", credentials);
    if (data.serverTime)
      clockOffset = data.serverTime - Math.floor(Date.now() / 1000);
    if (data.device) {
      try {
        token = await trustedDevice.remember(data);
        setSession(null);
      } catch {
        data = await api("login", { ...credentials, remember: false });
      }
    }
    if (!token) {
      if (!data.token) throw Error("Не удалось войти.");
      token = data.token;
      setSession(token);
    }
    form.reset();
    show(startPage());
  } catch (e) {
    error(e);
  } finally {
    $("#login button").disabled = false;
    $("#login button").textContent = "Войти →";
  }
};
$("#exit").onclick = async () => {
  const pending = api("logout");
  reset();
  try {
    await pending;
  } catch {
    $("#login small").textContent =
      "Локальный выход выполнен. Сервер не подтвердил завершение сессии.";
  }
};
function card(r, contact = false) {
  const date = new Date(r.created * 1000).toLocaleString("ru-RU", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Moscow",
  });
  const tel = ["phone", "max"].includes(r.channel);
  const title = escapeHTML(r.contact);
  const link = tel
    ? '<a href="tel:' + r.contact.replace(/[^\d+]/g, "") + '">' + title + "</a>"
    : title;
  const delivery =
    r.delivery === "sent"
      ? "<small>MAX · отправлено</small>"
      : '<button class="warn" data-do="retry">MAX · повторить отправку</button>';
  const options = Object.entries(states)
    .map(
      ([v, t]) =>
        '<option value="' +
        v +
        '" ' +
        (r.status === v ? "selected" : "") +
        ">" +
        t +
        "</option>",
    )
    .join("");
  return (
    '<article class="card" data-id="' +
    r.id +
    '"><div class="row"><small>' +
    labels[r.channel] +
    " · " +
    date +
    "</small>" +
    (contact
      ? "<small>Заявок · " + r.count + "</small>"
      : '<select aria-label="Статус заявки">' + options + "</select>") +
    "</div><strong>" +
    link +
    "</strong><p>" +
    escapeHTML(r.comment) +
    '</p><div class="row">' +
    (contact ? '<button data-do="history">История заявок</button>' : delivery) +
    '<button data-do="copy">Копировать</button>' +
    (contact ? "" : '<button data-do="remove">Удалить</button>') +
    "</div></article>"
  );
}
function render() {
  const q = $("#search").value.toLowerCase().trim();
  const contacts = page === "contacts";
  let items = rows.filter((r) => r.contact.toLowerCase().includes(q));
  if (contacts) {
    const map = new Map();
    for (const r of items) {
      const k = r.channel + ":" + r.contact.toLowerCase().replace(/^@/, "");
      if (!map.has(k)) map.set(k, { ...r, count: 0 });
      map.get(k).count++;
    }
    items = [...map.values()];
  } else if ($("#status").value)
    items = items.filter((r) => r.status === $("#status").value);
  if (!loaded) {
    $("#list").replaceChildren();
    $("#recent").replaceChildren();
    return;
  }
  $("#list").innerHTML =
    items.map((r) => card(r, contacts)).join("") ||
    (rows.length
      ? '<p class="card">Нет подходящих записей</p>'
      : '<p class="card">Заявок с сайта пока нет. Здесь появятся контакты и комментарии из формы записи.</p>');
  $("#recent").innerHTML =
    rows
      .slice(0, 3)
      .map((r) => card(r))
      .join("") || '<p class="card">Здесь появятся первые заявки с сайта.</p>';
}
async function mutate(el, action) {
  const id = el.closest("article").dataset.id;
  const r = rows.find((x) => x.id === id);
  if (
    action === "remove" &&
    !confirm(
      "Удалить заявку и её контакт из кабинета? Сообщение в MAX останется.",
    )
  )
    return;
  if (
    action === "retry" &&
    !confirm(
      "Отправить заявку ещё раз? Если MAX не вернул подтверждение, у Алисы может появиться дубль.",
    )
  )
    return;
  el.disabled = true;
  try {
    if (action === "history") {
      show("inbox");
      $("#search").value = r.contact;
      render();
      return;
    }
    if (action === "copy") {
      await navigator.clipboard.writeText(r.contact);
      el.textContent = "Скопировано";
      return;
    }
    await api(action, { id, status: el.value });
    if (token) load();
  } catch (e) {
    render();
    error(e);
  } finally {
    el.disabled = false;
  }
}
$("main").onclick = (e) => {
  if (e.target.dataset.do) mutate(e.target, e.target.dataset.do);
};
$("main").onchange = (e) => {
  if (e.target.closest("article")) mutate(e.target, "status");
};
$("#search").oninput = $("#status").onchange = render;
let qrOnly = false;
function draw({ total, qr, updated, stale }) {
  const overall = total;
  if (qrOnly) total = qr;
  document
    .querySelectorAll("[data-report]")
    .forEach((b) =>
      b.setAttribute(
        "aria-current",
        String(qrOnly === (b.dataset.report === "qr")),
      ),
    );
  const stamp = updated
    ? new Date(updated * 1000).toLocaleString("ru-RU", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "Europe/Moscow",
      })
    : "";
  const entries = Object.entries(total.series).sort(([a], [b]) =>
    a.localeCompare(b),
  );
  const peak = Math.max(1, ...Object.values(total.series));
  const bars = entries
    .map(
      ([date, value], i) =>
        '<rect rx="3" x="' +
        (i * 22 + 2) +
        '" y="' +
        (130 - (125 * value) / peak) +
        '" width="17" height="' +
        (125 * value) / peak +
        '"><title>' +
        escapeHTML(date) +
        " · " +
        value +
        "</title></rect>",
    )
    .join("");
  const cards = [
    [qrOnly ? "QR · визиты" : "Визиты", total.totals[0]],
    [
      qrOnly ? "Все визиты" : "Посетители",
      qrOnly ? overall.totals[0] : total.totals[1],
    ],
    [qrOnly ? "QR · посетители" : "QR · визиты", qr.totals[qrOnly ? 1 : 0]],
  ];
  $("#metrics").innerHTML =
    '<div class="grid">' +
    cards
      .map(
        ([name, v]) =>
          '<div class="card">' +
          name +
          "<b>" +
          Number(v).toLocaleString("ru") +
          "</b></div>",
      )
      .join("") +
    "</div>" +
    '<figure class="card"><strong>Визиты по дням</strong><svg viewBox="0 0 ' +
    Math.max(entries.length * 22, 120) +
    ' 135" preserveAspectRatio="none">' +
    bars +
    '</svg><div class="row"><small>' +
    escapeHTML(entries[0]?.[0] || "Нет данных") +
    "</small><small>" +
    escapeHTML(entries.at(-1)?.[0] || "") +
    "</small></div></figure><small>QR · переходы из ролика по метке qr_efir_10s. Метрика учитывает посетителей, согласившихся на аналитику.</small>" +
    (stamp
      ? "<p><small>" +
        (stale
          ? "Метрика временно недоступна. Последние данные за "
          : "Обновлено ") +
        stamp +
        " МСК</small></p>"
      : "");
}
async function report(days) {
  try {
    return await api("report", { days });
  } catch (e) {
    if (!token || e.message.includes("токен")) throw e;
    await new Promise((resolve) => setTimeout(resolve, 750));
    return api("report", { days });
  }
}
async function load(initialRows) {
  $("#loadInfo").textContent = "";
  const n = ++generation;
  $("#error").textContent = "";
  if (page === "settings") return;
  if (page === "gallery" || page === "sections") {
    try {
      await loadContent(n);
    } catch (e) {
      if (n === generation) error(e);
    }
    return;
  }
  if (page === "stats") {
    $("#metrics").textContent = "Получаем статистику…";
    report(Number($("#period").value))
      .then((data) => {
        if (n === generation) draw(data);
      })
      .catch((e) => {
        if (n === generation)
          $("#metrics").textContent = "Метрика недоступна. " + e.message;
      });
  }
  try {
    if (!loaded) $("#loadInfo").textContent = "Загружаем заявки…";
    const data = Array.isArray(initialRows)
      ? { rows: initialRows }
      : await api("inbox");
    if (n === generation) {
      loaded = true;
      $("#loadInfo").textContent = "";
      rows = data.rows;
      render();
    }
  } catch (e) {
    if (n === generation) {
      $("#loadInfo").textContent = "Не удалось загрузить заявки. Нажмите ↻.";
      error(e);
    }
  }
}
function show(next, initialRows) {
  page = next;
  $("#deviceInfo").textContent = token?.expires
    ? "Вход сохранён до " +
      new Date(token.expires * 1000).toLocaleDateString("ru-RU")
    : "Временный вход. Для сохранения выйдите и отметьте «Запомнить на 30 дней» при входе.";
  $("#entry").hidden = true;
  if (next === "sections" && !frame.hasAttribute("src")) {
    frame.loading = "eager";
    frame.src = frame.dataset.src;
  }
  if (token?.temporary)
    $("#deviceInfo").textContent =
      "Временный вход. На устройстве не удалось сохранить ключ.";
  $("#app").hidden = false;
  for (const button of document.querySelectorAll("nav button")) {
    const active = button.dataset.page === page;
    button.setAttribute("aria-current", String(active));
    if (active) $("header h1").textContent = button.textContent;
  }
  $("#sections").hidden = page !== "sections";
  $("#settings").hidden = page !== "settings";
  $("#stats").hidden = page !== "stats";
  $("#gallery").hidden = page !== "gallery";
  $("#people").hidden = !["inbox", "contacts"].includes(page);
  $("#status").hidden = page === "contacts";
  $("#search").value = $("#status").value = "";
  render();
  load(initialRows);
  if (token?.temporary)
    $("#error").textContent =
      "Вход выполнен только на этот раз. Хранилище устройства недоступно.";
  window.scrollTo(0, 0);
}
for (const button of document.querySelectorAll("nav button"))
  button.onclick = () => show(button.dataset.page);
$("#more").onclick = () => show("inbox");
$("#period").onchange = $("#refresh").onclick = load;
$("#upload").onsubmit = async (e) => {
  e.preventDefault();
  const form = e.currentTarget,
    data = new FormData(form),
    tags = data.getAll("tags");
  if (!String(data.get("title")).trim())
    return error(Error("Опишите фотографию."));
  if (!tags.length) return error(Error("Выберите категорию."));
  const button = form.querySelector("button");
  button.disabled = true;
  try {
    const image = await jpeg(data.get("photo"));
    if (!confirm("Опубликовать фотографию на makeup-nk.ru?")) return;
    await api("upload", { tags, title: data.get("title"), image });
    activeAlbum = tags[0];
    form.reset();
    await load();
  } catch (e) {
    error(e);
  } finally {
    button.disabled = false;
  }
};

document.addEventListener("visibilitychange", () => {
  if (!token) return;
  if (["gallery", "sections", "settings"].includes(page)) return;
  if (document.hidden) {
    ++generation;
    rows = [];
    for (const id of ["list", "recent", "metrics", "albums"])
      $("#" + id).replaceChildren();
  } else load();
});

async function jpeg(file) {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas"),
    scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  canvas.width = bitmap.width * scale;
  canvas.height = bitmap.height * scale;
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const image = canvas.toDataURL("image/jpeg", 0.84).split(",")[1];
  if (image.length > 2400000)
    throw Error("Выберите фотографию меньшего размера.");
  return image;
}
const categories = { makeup: "Макияж", hair: "Причёски", look: "Образы" };
const startPage = () =>
  location.hash === "#inbox" ? "inbox" : $("#startPage").value || "stats";
for (const b of document.querySelectorAll("nav button"))
  $("#startPage").add(new Option(b.textContent.trim(), b.dataset.page));
$("#startPage").value = readSetting("bs-page") || "stats";
$("#period").value = $("#defaultPeriod").value = readSetting("bs-days") || "7";
$("#preferences").onsubmit = (e) => {
  e.preventDefault();
  localStorage.setItem("bs-page", $("#startPage").value);
  localStorage.setItem("bs-days", $("#defaultPeriod").value);
  $("#period").value = $("#defaultPeriod").value;
  $("#preferences small").textContent = "Настройки сохранены";
};
$("#leave").onclick = () => $("#exit").click();
for (const b of document.querySelectorAll("[data-open]"))
  b.onclick = () => show(b.dataset.open);
for (const b of document.querySelectorAll("[data-report]"))
  b.onclick = () => {
    qrOnly = b.dataset.report === "qr";
    load();
  };
let sectionData = {},
  photos = [],
  original,
  activeAlbum = "makeup";
const photoUrl = (x) =>
  x.file ? "../assets/" + x.file : endpoint + "?photo=" + x.id;
function album(key) {
  const details = document.createElement("details");
  details.dataset.album = key;
  const items = photos.filter((x) =>
    key === "hidden" ? x.hidden : !x.hidden && x.tags.includes(key),
  );
  details.innerHTML =
    "<summary>" +
    (categories[key] || "Скрытые") +
    " · Фото (" +
    items.length +
    ')</summary><div class="tiles"></div>';
  if (categories[key]) {
    const add = document.createElement("button");
    add.textContent = "＋ Добавить в раздел";
    add.onclick = () => {
      activeAlbum = key;
      show("gallery");
      $("#addPhoto").open = true;
      for (const cb of document.querySelectorAll("#upload [name=tags]"))
        cb.checked = cb.value === key;
      window.scrollTo(0, 0);
    };
    details.querySelector("summary").after(add);
  }
  const grid = details.querySelector(".tiles");
  for (const item of items) {
    const cell = document.createElement("div");
    cell.className = "tile";
    cell.innerHTML =
      '<img loading="lazy" alt=""><small></small><button type="button">Изменить</button>';
    cell.querySelector("img").src = photoUrl(item);
    cell.querySelector("small").textContent = item.title;
    cell.querySelector("button").onclick = () => editPhoto(item, key);
    grid.append(cell);
  }
  return details;
}
function editPhoto(item, key) {
  const dialog = document.createElement("dialog");
  dialog.innerHTML =
    '<form class="editor"><h2>Редактировать фото</h2><img alt=""><label>Описание<input required maxlength="100" name="caption"></label><div class="tags"></div><button class="primary">Сохранить на сайте</button><button type="button" class="remove">Убрать из раздела</button><button type="button" class="cancel">Отмена</button><small role="alert"></small></form>';
  document.body.append(dialog);
  const form = dialog.querySelector("form");
  form.querySelector("img").src = photoUrl(item);
  form.elements.caption.value = item.title;
  for (const [id, name] of Object.entries(categories)) {
    const label = document.createElement("label");
    label.innerHTML =
      '<input name="tags" type="checkbox" value="' + id + '">' + name;
    label.firstChild.checked = !item.hidden && item.tags.includes(id);
    form.querySelector(".tags").append(label);
  }
  dialog.onclose = () => dialog.remove();
  form.querySelector(".cancel").onclick = () => dialog.close();
  const remove = form.querySelector(".remove");
  if (key === "hidden") remove.textContent = "Удалить навсегда";
  if (key === "hidden" && item.file) remove.hidden = true;
  async function save(tags, del = false) {
    const title = form.elements.caption.value.trim();
    if (!title) return;
    if (del && !confirm("Удалить загруженное фото из хранилища?")) return;
    form.querySelectorAll("button").forEach((b) => (b.disabled = true));
    try {
      await api(del ? "hide" : "editPhoto", { id: item.id, tags, title });
      dialog.close();
      activeAlbum = key;
      if (page === "sections") {
        const data = await api("gallery");
        if (page === "sections") {
          const base = await fetch("works.json").then((r) => r.json());
          mergePhotos(base, data.items);
          for (const d of document.querySelectorAll("#blocks [data-album]")) {
            const next = album(d.dataset.album);
            next.open = d.open;
            d.replaceWith(next);
          }
        }
      } else await load();
    } catch (e) {
      form.querySelector("small").textContent = e.message;
    } finally {
      form.querySelectorAll("button").forEach((b) => (b.disabled = false));
    }
  }
  remove.onclick = () =>
    save(
      item.tags.filter((t) => t !== key),
      key === "hidden",
    );
  form.onsubmit = (e) => {
    e.preventDefault();
    save(new FormData(form).getAll("tags"));
  };
  dialog.showModal();
}
const frame = $("#preview iframe");
$("#closePreview").onclick = () => $("#preview").close();
$("#width").onclick = () => {
  frame.classList.toggle("wide");
  frame.style.zoom = frame.classList.contains("wide")
    ? Math.min(1, ($("#preview").clientWidth - 34) / 1200)
    : 1;
  $("#width").textContent = frame.classList.contains("wide")
    ? "Телефон"
    : "Компьютер";
};
let previewRequest = 0;
function preview(data, key) {
  const request = ++previewRequest;
  const doc = frame.contentDocument;
  if (!doc?.querySelector(".hero") && doc?.URL === "about:blank") {
    frame.addEventListener(
      "load",
      () => {
        if (
          request === previewRequest &&
          page === "sections" &&
          token &&
          frame.contentDocument?.querySelector(".hero")
        )
          preview(data, key);
      },
      { once: true },
    );
  }
  if (!doc?.querySelector(".hero"))
    return error(Error("Сайт ещё загружается. Попробуйте снова."));
  for (const [, selector, photo] of Object.values(bsSections)) {
    doc
      .querySelector(selector)
      .replaceChildren(
        ...Array.from(original.querySelector(selector).childNodes, (n) =>
          n.cloneNode(true),
        ),
      );
    if (photo)
      doc.querySelector(photo).src = original
        .querySelector(photo)
        .getAttribute("src");
  }
  applySections(doc, data);
  $("#preview").showModal();
  doc
    .querySelector(key ? bsSections[key][1] : ".hero")
    .scrollIntoView({ block: "center", behavior: "instant" });
}
$("#viewSite").onclick = () => preview(sectionData);
function section(key) {
  const [title, selector, img] = bsSections[key],
    saved = sectionData[key] || {};
  const block = document.createElement("div");
  block.className = "card block";
  const defaultText = Array.from(
    original.querySelector(selector).childNodes,
    (n) => (n.nodeName === "BR" ? "\n" : n.textContent),
  ).join("");
  block.innerHTML =
    '<div class="row"><h2>' +
    title +
    '</h2><button class="toggle">Изменить</button></div><p></p><form class="editor" hidden><label>Описание<textarea name="copy" maxlength="500" required></textarea></label><div class="row"><button type="button" class="view">Предпросмотр</button><button class="primary">Опубликовать</button></div><button type="button" class="undo">Вернуть исходный раздел</button><small role="alert"></small></form>';
  const form = block.querySelector("form");
  block.querySelector("p").textContent = form.elements.copy.value =
    saved.text || defaultText;
  block.querySelector(".toggle").onclick = (e) => {
    form.hidden = !form.hidden;
    e.target.textContent = form.hidden ? "Изменить" : "Закрыть";
  };
  let image,
    defaultPhoto = false;
  if (img) {
    const cover = document.createElement("img");
    cover.className = "cover";
    const initial = "../" + original.querySelector(img).getAttribute("src");
    cover.src = saved.photo ? endpoint + "?photo=" + saved.photo : initial;
    block.querySelector(".row").prepend(cover);
    const label = document.createElement("label");
    label.innerHTML =
      'Заменить фото<input type="file" accept="image/*"><button type="button">Исходное фото</button>';
    form.prepend(label);
    const file = label.querySelector("input");
    file.onchange = async () => {
      if (!file.files.length) return;
      form.querySelectorAll("button").forEach((b) => (b.disabled = true));
      try {
        image = await jpeg(file.files[0]);
        cover.src = "data:image/jpeg;base64," + image;
        defaultPhoto = false;
      } catch (e) {
        form.querySelector("small").textContent = e.message;
      } finally {
        form.querySelectorAll("button").forEach((b) => (b.disabled = false));
      }
    };
    label.querySelector("button").onclick = (e) => {
      e.preventDefault();
      image = null;
      defaultPhoto = true;
      cover.src = initial;
      file.value = "";
    };
    if (!categories[key]) {
      const d = document.createElement("details");
      d.innerHTML =
        "<summary>Фото (1)</summary><button>Заменить фотографию</button>";
      d.querySelector("button").onclick = () => {
        if (form.hidden) block.querySelector(".toggle").click();
        file.click();
      };
      d.prepend(cover.cloneNode());
      d.querySelector("summary").after(d.querySelector("img"));
      block.append(d);
    }
  }
  if (categories[key]) block.append(album(key));
  form.querySelector(".view").onclick = () =>
    preview(
      {
        ...sectionData,
        [key]: {
          text: form.elements.copy.value,
          preview: block.querySelector("img")?.src,
        },
      },
      key,
    );
  async function publish(reset) {
    if (
      !confirm(
        (reset ? "Вернуть исходный раздел" : "Опубликовать изменения раздела") +
          " «" +
          title +
          "»?",
      )
    )
      return;
    form.querySelectorAll("button").forEach((b) => (b.disabled = true));
    try {
      const result = await api("section", {
        name: key,
        text: form.elements.copy.value,
        image,
        defaultPhoto,
        version: saved.version,
        reset,
      });
      sectionData = result.sections;
      block.replaceWith(section(key));
    } catch (e) {
      form.querySelector("small").textContent = e.message;
    } finally {
      form.querySelectorAll("button").forEach((b) => (b.disabled = false));
    }
  }
  form.onsubmit = (e) => {
    e.preventDefault();
    publish(false);
  };
  form.querySelector(".undo").onclick = () => publish(true);
  return block;
}
async function loadContent(n) {
  const [base, data, html] = await Promise.all([
    fetch("works.json").then((r) => r.json()),
    api("gallery"),
    fetch("/").then((r) => r.text()),
  ]);
  if (n !== generation) return;
  original = new DOMParser().parseFromString(html, "text/html");
  sectionData = data.sections || {};
  mergePhotos(base, data.items);
  if (page === "gallery") {
    $("#albums").replaceChildren(
      ...[...Object.keys(categories), "hidden"].map(album),
    );
    $("#albums").children[
      Object.keys(categories).concat("hidden").indexOf(activeAlbum)
    ].open = true;
  } else {
    $("#blocks").replaceChildren(...Object.keys(bsSections).map(section));
    $("#blocks").append(album("look"));
  }
}
async function resume() {
  $("#checking").hidden = false;
  $("#login").hidden = true;
  $("#retryLogin").hidden = true;
  $("#login small").textContent = "";
  try {
    const saved = await trustedDevice.read().catch(() => null);
    token = saved || token;
    if (!token) return;
    const dest = startPage();
    let first;
    if (["stats", "inbox", "contacts"].includes(dest))
      first = (await api("inbox")).rows;
    else await api("session");
    show(dest, first);
  } catch (e) {
    $("#retryLogin").hidden = !token;
    token = null;
    $("#login small").textContent = e.message;
  } finally {
    $("#checking").hidden = true;
    $("#login").hidden = false;
  }
}
$("#retryLogin").onclick = () => {
  token = readSetting("bs-session", true);
  resume();
};
window.addEventListener("hashchange", () => {
  if (token && location.hash === "#inbox") show("inbox");
});
resume();

function mergePhotos(base, items) {
  photos = [
    ...items.filter((x) => x.id.length === 32),
    ...base.map((x) => ({ ...x, ...items.find((i) => i.id === x.id) })),
  ];
}

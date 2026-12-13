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
let token = sessionStorage.getItem("bs-session"),
  page = "stats",
  rows = [],
  generation = 0;
function reset() {
  ++generation;
  sessionStorage.removeItem("bs-session");
  token = null;
  rows = [];
  $("#entry").hidden = false;
  $("#app").hidden = true;
  for (const id of ["list", "recent", "metrics", "works", "error"])
    $("#" + id).replaceChildren();
  $("#search").value = "";
  $("#upload").reset();
  $("#login").reset();
}
async function api(action, fields = {}) {
  const current = token;
  const r = await fetch(endpoint, {
    method: "POST",
    credentials: "omit",
    redirect: "error",
    headers: {
      "Content-Type": "application/json",
      ...(current ? { "X-Session": current } : {}),
    },
    body: JSON.stringify({ action, ...fields }),
    signal: AbortSignal.timeout(25000),
  });
  if (r.status === 401) {
    if (current === token) reset();
    throw Error(
      current ? "Сессия истекла. Войдите снова." : "Проверьте логин и пароль.",
    );
  }
  if (r.status === 429)
    throw Error("Много попыток. Попробуйте через 10 минут.");
  if (r.status === 503 && action === "report")
    throw Error("Для Метрики нужен токен чтения на сервере.");
  if (!r.ok) throw Error("Сервис недоступен. Повторите позже.");
  const result = await r.json();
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
  try {
    const data = await api("login", Object.fromEntries(new FormData(form)));
    if (!data.token) throw Error("Кабинет ещё не подключён.");
    token = data.token;
    sessionStorage.setItem("bs-session", token);
    form.reset();
    show("stats");
  } catch (e) {
    error(e);
  } finally {
    $("#login button").disabled = false;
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
  $("#list").innerHTML =
    items.map((r) => card(r, contacts)).join("") ||
    '<p class="card">Нет подходящих записей</p>';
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
function draw({ total, qr, updated, stale }) {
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
    ["Визиты", total.totals[0]],
    ["Посетители", total.totals[1]],
    ["QR · визиты", qr.totals[0]],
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
async function load() {
  const n = ++generation;
  $("#error").textContent = "";
  if (page === "gallery") {
    try {
      const [base, { items }] = await Promise.all([
        fetch("works.json").then((r) => r.json()),
        api("gallery"),
      ]);
      if (n !== generation) return;
      const hidden = new Set(items.filter((x) => x.hidden).map((x) => x.id));
      $("#works").innerHTML = [...items.filter((x) => !x.hidden), ...base]
        .map((x) => {
          const src = x.file
            ? "../assets/" + x.file
            : endpoint + "?photo=" + x.id;
          return (
            '<div class="card"><img loading="lazy" src="' +
            src +
            '" alt=""><small>' +
            escapeHTML(x.title) +
            '</small><button data-photo="' +
            x.id +
            '" value="' +
            (hidden.has(x.id) ? "restore" : "hide") +
            '">' +
            (hidden.has(x.id) ? "Вернуть" : x.file ? "Скрыть" : "Удалить") +
            "</button></div>"
          );
        })
        .join("");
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
    const data = await api("inbox");
    if (n === generation) {
      rows = data.rows;
      render();
    }
  } catch (e) {
    if (n === generation) error(e);
  }
}
function show(next) {
  page = next;
  $("#entry").hidden = true;
  $("#app").hidden = false;
  for (const button of document.querySelectorAll("nav button")) {
    const active = button.dataset.page === page;
    button.setAttribute("aria-current", String(active));
    if (active) $("header h1").textContent = button.textContent;
  }
  $("#stats").hidden = page !== "stats";
  $("#gallery").hidden = page !== "gallery";
  $("#people").hidden = !["inbox", "contacts"].includes(page);
  $("#status").hidden = page === "contacts";
  $("#search").value = $("#status").value = "";
  render();
  load();
  window.scrollTo(0, 0);
}
for (const button of document.querySelectorAll("nav button"))
  button.onclick = () => show(button.dataset.page);
$("#more").onclick = () => show("inbox");
$("#period").onchange = $("#refresh").onclick = load;
$("#works").onclick = async (e) => {
  const button = e.target.closest("button");
  if (!button || !confirm(button.textContent + " фото на сайте?")) return;
  button.disabled = true;
  try {
    await api(button.value, { id: button.dataset.photo });
    await load();
  } catch (e) {
    error(e);
  } finally {
    button.disabled = false;
  }
};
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
    const bitmap = await createImageBitmap(data.get("photo"));
    const canvas = document.createElement("canvas"),
      scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    canvas.width = bitmap.width * scale;
    canvas.height = bitmap.height * scale;
    canvas
      .getContext("2d")
      .drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const image = canvas.toDataURL("image/jpeg", 0.84).split(",")[1];
    if (image.length > 2400000)
      throw Error("Выберите фотографию меньшего размера.");
    if (!confirm("Опубликовать фотографию на makeup-nk.ru?")) return;
    await api("upload", { tags, title: data.get("title"), image });
    form.reset();
    await load();
  } catch (e) {
    error(e);
  } finally {
    button.disabled = false;
  }
};
if (token) show("stats");
document.addEventListener("visibilitychange", () => {
  if (!token) return;
  if (document.hidden) {
    ++generation;
    rows = [];
    for (const id of ["list", "recent", "metrics", "works"])
      $("#" + id).replaceChildren();
  } else load();
});

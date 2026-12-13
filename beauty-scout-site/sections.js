window.bsSections = {
  hero: ["Главный баннер", ".hero .sub", ".hero .back"],
  makeup: ["Макияж", ".s0 small", ".s0 img"],
  hair: ["Причёски", ".s1 small", ".s1 img"],
  course: ["Обучение", ".s2 small", ".s2 img"],
  about: ["Обо мне", ".bio h2 + p", ".arch img"],
  contacts: ["Контакты", "footer section:last-child p"],
};
window.applySections = function (doc, sections) {
  for (const [key, [, selector, photo]] of Object.entries(bsSections)) {
    const value = sections[key],
      text = doc.querySelector(selector);
    if (!value || !text) continue;
    text.replaceChildren();
    value.text.split("\n").forEach((line, i) => {
      if (i) text.append(doc.createElement("br"));
      text.append(line);
    });
    if (photo && (value.preview || value.photo))
      doc.querySelector(photo).src =
        value.preview ||
        window.BEAUTY_SCOUT_BOOKING.endpoint + "?photo=" + value.photo;
  }
};

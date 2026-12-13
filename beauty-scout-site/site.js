const modal=document.querySelector('dialog'),heading=document.querySelector('#dialogTitle'),content=document.querySelector('#contents');
const services=[["Макияж","Дневной · Вечерний · Свадебный","Дневной, вечерний или свадебный макияж. Обсудите с Алисой желаемый образ и дату."],["Причёски","Локоны · Собранные образы","Обсудите с Алисой длину волос, желаемую укладку и дату."],["Обучение","Индивидуальный урок по макияжу","Напишите Алисе, чему хотите научиться: подобрать повседневный макияж, разобраться с косметикой или отработать конкретный приём."]];
function panel(title){modal.classList.remove('has-service-gallery');heading.textContent=title;content.replaceChildren();if(!modal.open)modal.showModal();modal.scrollTop=0}

function formatBookingPhone(value){
  const digits=value.replace(/\D/g,'');
  if(value.trim().startsWith('+') && digits && digits[0]!=='7')return '+'+digits.slice(0,15);
  let local=digits;
  if((value.trim().startsWith('+7') && digits.startsWith('7')) || (digits.length===11 && /^[78]/.test(digits)))local=digits.slice(1);
  if(local.length===11 && /^[78]/.test(local))local=local.slice(1);
  local=local.slice(0,10);
  if(!local)return '+7 ';
  let formatted='+7 ('+local.slice(0,3);
  if(local.length>3)formatted+=') '+local.slice(3,6);
  if(local.length>6)formatted+='-'+local.slice(6,8);
  if(local.length>8)formatted+='-'+local.slice(8,10);
  return formatted;
}
function applyBookingPhone(input,raw,cursor=raw.length){
  const formatted=formatBookingPhone(raw);
  const digitCount=raw.slice(0,cursor).replace(/\D/g,'').length;
  input.value=formatted;
  let position=formatted.length;
  if(cursor<raw.length){
    let seen=0;
    for(let i=0;i<formatted.length;i++){
      if(/\d/.test(formatted[i]))seen++;
      if(seen>=digitCount){position=i+1;break;}
    }
    if(formatted.startsWith('+7'))position=Math.max(3,position);
  }
  if(document.activeElement===input)input.setSelectionRange(position,position);
}

function initBookingForm(){
  const form=document.getElementById('booking-form');
  const state=form.querySelector('.booking-form-status'), send=form.querySelector('button');
  const channel=form.elements.namedItem('channel'), contact=form.elements.namedItem('contact'), note=form.elements.namedItem('comment');
  const contactLabel=document.getElementById('booking-contact-label');
  const channels={
    phone:['Номер телефона','+7 (___) ___-__-__',true],
    max:['Номер, привязанный к MAX','+7 (___) ___-__-__',true],
    telegram:['Имя пользователя в Telegram','@username',false],
    vk:['Короткий адрес страницы ВКонтакте','Например, id123456',false],
    instagram:['Имя пользователя в Instagram','@username',false],
  };
  function syncContact(clear){
    const rule=Object.hasOwn(channels,channel.value)?channels[channel.value]:null;
    contactLabel.hidden=contact.hidden=contact.disabled=!rule;
    contact.required=!!rule;
    contact.removeAttribute('aria-invalid');
    if(clear)contact.value='';
    if(!rule)return;
    contactLabel.textContent=rule[0];
    contact.placeholder=rule[1];
    contact.type=rule[2]?'tel':'text';
    contact.inputMode=rule[2]?'tel':'text';
    contact.autocomplete=rule[2]?'tel':'off';
    contact.autocapitalize='none';
    if(rule[2]&&!contact.value)contact.value='+7 ';
  }
  channel.addEventListener('change',()=>{syncContact(true);state.textContent='';});
  const phoneSelected=()=>channel.value==='phone'||channel.value==='max';
  contact.addEventListener('input',()=>{
    if(phoneSelected())applyBookingPhone(contact,contact.value,contact.selectionStart??contact.value.length);
  });
  contact.addEventListener('paste',e=>{
    if(!phoneSelected()||!e.clipboardData)return;
    const text=e.clipboardData.getData('text').trim();
    const digits=text.replace(/\D/g,'');
    if(digits.length<10||!/^\+?[0-9 ()-]+$/.test(text))return;
    e.preventDefault();
    applyBookingPhone(contact,text);
  });
  contact.addEventListener('keydown',e=>{
    if(!phoneSelected()||!['Backspace','Delete'].includes(e.key)||contact.selectionStart!==contact.selectionEnd)return;
    const raw=contact.value, caret=contact.selectionStart??0, at=e.key==='Backspace'?caret-1:caret, dir=e.key==='Backspace'?-1:1;
    if(at<0||at>=raw.length||/\d/.test(raw[at]))return;
    let digit=at;
    while(digit>=0&&digit<raw.length&&!/\d/.test(raw[digit]))digit+=dir;
    if(digit<0||digit>=raw.length||(raw.startsWith('+7')&&digit<2))return;
    e.preventDefault();applyBookingPhone(contact,raw.slice(0,digit)+raw.slice(digit+1),digit);
  });
  syncContact(false);
  const config=window.BEAUTY_SCOUT_BOOKING||{};
  const endpoint=config.endpoint === 'https://functions.yandexcloud.net/d4ep8onmo9avhifs5t55' ? config.endpoint : '';
  const policy=typeof config.privacyUrl==='string' && (/^\/(?!\/)[A-Za-z0-9/_.-]+$/.test(config.privacyUrl)||/^https:\/\//.test(config.privacyUrl)) ? config.privacyUrl : '';
  const consentUrl=typeof config.consentUrl==='string' && /^\/(?!\/)[A-Za-z0-9/_.-]+$/.test(config.consentUrl) ? config.consentUrl : '';
  const ready=!!(config.enabled===true && endpoint && policy && consentUrl && config.consentVersion && location.origin==='https://makeup-nk.ru');
  const alternative=document.querySelector('.booking-no-form');
  if(alternative)alternative.hidden=ready;
  form.hidden=!ready;
  let cb;
  if(ready){
    const consent=document.createElement('label');consent.className='booking-consent';
    cb=document.createElement('input');cb.type='checkbox';cb.required=true;
    const link=document.createElement('a');link.href=policy;link.target='_blank';link.rel='noopener';link.textContent='политикой обработки персональных данных';
    const copy=document.createElement('span');const terms=document.createElement('a');terms.href=consentUrl;terms.target='_blank';terms.rel='noopener';terms.textContent='согласие на обработку контактных данных';
    copy.append('Даю ',terms,' для ответа на заявку. Ознакомлен(а) с ',link,'.');
    consent.append(cb,copy);form.insertBefore(consent,send);
    send.disabled=false;state.textContent='';
  }
  let requestId;
  form.addEventListener('input',()=>{requestId=null});
  form.addEventListener('submit',async e=>{
    e.preventDefault();
    if(!ready || !cb.checked || send.disabled || form.elements.namedItem('website').value)return;
    const choice=channel.value, raw=contact.value.trim();
    if(!Object.hasOwn(channels,choice))return;
    const tel=channels[choice][2], digits=raw.replace(/\D/g,'');
    const valid=tel ? /^\+?[0-9 ()-]{1,32}$/.test(raw)&&(raw.startsWith('+7')?digits.length===11:digits.length>=10&&digits.length<=15)
      : ({telegram:/^@?[A-Za-z0-9_]{5,32}$/,vk:/^[A-Za-z0-9_.]{2,64}$/,instagram:/^@?[A-Za-z0-9_.]{1,30}$/})[choice].test(raw);
    if(!valid){
      contact.setAttribute('aria-invalid','true');state.textContent=tel?'Введите номер полностью, например +7 (999) 123-45-67.':'Проверьте имя пользователя.';contact.focus();return;
    }
    contact.removeAttribute('aria-invalid');send.disabled=true;state.textContent='Отправляем заявку…';
    try{
      const result=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json'},mode:'cors',credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',
        body:JSON.stringify({requestId:requestId??=crypto.randomUUID().replaceAll("-",""),channel:choice,contact:raw,comment:note.value.trim(),consent:true,consentVersion:config.consentVersion,website:''}),signal:AbortSignal.timeout(12000)});
      if(!result.ok || (await result.json()).ok!==true)throw Error('submission_failed');
      window.bsGoal?.('booking_success');
      requestId=null;form.reset();syncContact(true);state.textContent='Заявка отправлена. Алиса ответит выбранным способом, чтобы подтвердить запись.';
    }catch{state.textContent='Не удалось отправить заявку. Попробуйте ещё раз или напишите Алисе в мессенджере.';}
    finally{send.disabled=false;}
  });
}
initBookingForm();
function addAction(){const link=document.createElement('a');link.className='pill';link.textContent='Записаться →';link.href='#booking';link.onclick=()=>modal.close();content.append(link)}
modal.querySelector('.close').onclick=()=>modal.close();modal.addEventListener('click',e=>{if(e.target!==modal)return;const r=modal.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)modal.close()});

document.querySelector('[data-about]').addEventListener('click', () => {
  panel('Алиса · Beauty Scout');
  const intro = document.createElement('p');
  intro.textContent = 'Я принимаю в салоне Dream Room в Нижнекамске, на улице Бызова, 2к2. Можно записаться на макияж, причёску, полный образ или индивидуальное обучение.';
  content.append(intro);
  const portfolio = document.createElement('a');
  portfolio.className = 'channel';
  portfolio.href = '#works';
  portfolio.textContent = 'Посмотреть мои работы →';
  portfolio.addEventListener('click', () => modal.close());
  content.append(portfolio);
  addAction('Обсудить образ с Алисой');
});

async function initGallery(){
  const endpoint=window.BEAUTY_SCOUT_BOOKING?.endpoint;
  let servicePhotos;
  const galleryReady=loadPhotos();
  async function loadPhotos(){
  if(location.origin==='https://makeup-nk.ru' && endpoint){
    try{
      const res=await fetch(endpoint,{method:'POST',credentials:'omit',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action:'gallery'}),signal:AbortSignal.timeout(2500)});
      const {items,sections}=await res.json();
      applySections(document,sections||{});
      const container=document.querySelector('.slide-photos');
      for(const item of items.slice().reverse()){
        if(item.hidden){
          for(const el of container.querySelectorAll('[data-look]'))if(el.dataset.look===item.id)el.remove();
          continue;
        }
        if(item.id.length < 4){
          const existing=Array.from(container.querySelectorAll('[data-look]')).find(el=>el.dataset.look===item.id);
          if(existing){existing.dataset.categories=item.tags.join(' ');existing.querySelector('img').alt=item.title}
          continue;
        }
        const slide=document.createElement('button'),img=new Image();
        slide.className='slide';slide.dataset.look=item.id;slide.dataset.categories=item.tags.join(' ');
        img.alt=item.title;img.src=endpoint+'?photo='+encodeURIComponent(item.id);img.loading='lazy';
        slide.append(img);container.prepend(slide);
      }
    }catch{ /* Keep the bundled portfolio available offline. */ }
  }
  }
document.querySelectorAll('[data-service]').forEach(button=>button.onclick=async()=>{
  await galleryReady;
  const index=Number(button.dataset.service),[name,,desc]=services[index], photos=servicePhotos[index];
  panel(name);
  window.bsGoal?.(['service_makeup','service_hair','service_course'][index]);
  modal.classList.toggle('has-service-gallery',photos.length>0);
  if (index === 2) addCourseProgram();
  else {
    const p=document.createElement('p');p.textContent=desc;content.append(p);
    if(photos.length)addServiceGallery(name,photos);
  }
  addAction();
});
  await galleryReady;
  const visibleSlides=[...document.querySelectorAll('.slide[data-categories]')];
  for(const filter of document.querySelectorAll('[data-category]')){
    filter.hidden=!visibleSlides.some(s=>inCategory(s,filter.dataset.category));
  }
  document.querySelector('.showcase').hidden=!visibleSlides.length;
const allSlides = [...document.querySelectorAll('.slide[data-categories]')];
function inCategory(slide, category) {
  return category === 'all' || slide.dataset.categories.split(' ').includes(category);
}
servicePhotos = ['makeup','hair','course'].map(category =>
  allSlides.filter(slide => inCategory(slide, category)).map(slide => {
    const img = slide.querySelector('img');
    return [img.getAttribute('src'), img.alt];
  })
);
function addCourseProgram() {
  const program = document.createElement('section');
  program.className = 'course-program';
  program.setAttribute('aria-labelledby','course-name');
  const format = document.createElement('p');
  format.className = 'course-format';
  format.textContent = 'Индивидуально · 1 занятие · 3 часа';
  const name = document.createElement('h3');
  name.id = 'course-name';
  name.textContent = 'Сам себе визажист';
  const steps = document.createElement('ol');
  for (const step of [
    'Уход за кожей и подготовка к макияжу',
    'Дневной макияж',
    'Как превратить дневной макияж в вечерний',
    'Разбор вашей косметички',
    'Подбор косметики и кистей'
  ]) {
    const item = document.createElement('li');
    item.textContent = step;
    steps.append(item);
  }
  program.append(format,name,steps);
  content.append(program);
}
function addServiceGallery(name, items) {
  const gallery=document.createElement('section');
  gallery.className='service-gallery';
  gallery.setAttribute('aria-label','Работы: '+name.toLowerCase());
  const figure=document.createElement('figure'), photo=document.createElement('img'), caption=document.createElement('figcaption');
  photo.decoding='async';
  caption.setAttribute('aria-live','polite');
  figure.append(photo,caption);
  const controls=document.createElement('div'), prev=document.createElement('button'), next=document.createElement('button'), count=document.createElement('span');
  controls.className='service-gallery-controls';
  prev.type=next.type='button';
  prev.textContent='←';next.textContent='→';
  prev.setAttribute('aria-label','Предыдущая работа');next.setAttribute('aria-label','Следующая работа');
  controls.append(prev,count,next);gallery.append(figure,controls);
  let index=0,start=null;
  function draw() {
    const [file,label]=items[index];
    photo.src=file;
    photo.alt=label;caption.textContent=label;count.textContent=(index+1)+' / '+items.length;
  }
  function step(delta) {index=(index+delta+items.length)%items.length;draw();window.bsGoal?.('gallery_step');}
  prev.onclick=()=>step(-1);next.onclick=()=>step(1);
  gallery.addEventListener('keydown',e=>{
    if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();step(e.key==='ArrowLeft'?-1:1);}
  });
  figure.addEventListener('touchstart',e=>{const t=e.touches[0];start=e.touches.length===1?[t.clientX,t.clientY]:null;},{passive:true});
  figure.addEventListener('touchcancel',()=>{start=null;},{passive:true});
  figure.addEventListener('touchend',e=>{
    if(!start||!e.changedTouches.length)return;
    const t=e.changedTouches[0],dx=t.clientX-start[0],dy=t.clientY-start[1];start=null;
    if(Math.abs(dx)>38&&Math.abs(dx)>Math.abs(dy)*1.3)step(dx<0?1:-1);
  },{passive:true});
  draw();content.append(gallery);
}
document.querySelectorAll('[data-look]').forEach(el=>el.onclick=()=>{const img=el.querySelector('img').cloneNode();panel(img.alt);window.bsGoal?.('photo_open');img.loading='eager';content.append(img);addAction(img.alt)});
const showcase = document.querySelector('.showcase');
if(!allSlides.length)return;
let slides = allSlides;
const orbit = showcase.classList.contains('orbit');
const play = showcase.querySelector('.slide-play');
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const phone = matchMedia('(max-width:700px)');
const dots = showcase.querySelector('.slide-dots');
let current = 0;
let orbitSteps = 0;
let playing = !motion.matches;
let visible = false;
let timer;
let gesture = null;

function refreshPlayback() {
  clearTimeout(timer);
  const running = playing && visible && !document.hidden && !modal.open && !gesture;
  play.textContent = playing ? 'Ⅱ' : '▷';
  play.setAttribute('aria-label', playing ? 'Приостановить слайд-шоу' : 'Запустить слайд-шоу');
  if (running) timer = setTimeout(() => changeSlide(1), 3600);
}

function movePhoto(slide, from, to, duration) {
  if (motion.matches) return;
  slide.animate([
    { transform: 'translateX(' + from + '%)', visibility: 'visible' },
    { transform: 'translateX(' + to + '%)', visibility: 'visible' }
  ], { duration, easing: 'cubic-bezier(.25,.65,.25,1)' });
}

function changeSlide(step, offset = 0) {
  if (orbit) {
    const outgoing = slides[current];
    // Keep the visual angle continuous when the selected photo wraps around.
    orbitSteps += step;
    photos.style.setProperty('--phase', (-360 * orbitSteps / slides.length) + 'deg');
    current = (current + step + slides.length) % slides.length;
    updateOrbitCards();
    if (phone.matches && !motion.matches) {
      const shift = Math.sign(step) * 100;
      const duration = Math.max(170, 480 * (1 - Math.abs(offset) / 100));
      movePhoto(outgoing, offset, -shift, duration);
      movePhoto(slides[current], shift + offset, 0, duration);
    }
    refreshPlayback();
    return;
  }
  const previous = slides[current];
  const oldBase = showcase.querySelector('.is-previous');
  if (oldBase) oldBase.classList.remove('is-previous');
  previous.classList.replace('is-current', 'is-previous');
  previous.inert = true;
  current = (current + step + slides.length) % slides.length;
  const incoming = slides[current];
  // Commit the starting opacity even when reversing onto the previous image.
  void incoming.offsetWidth;
  incoming.classList.add('is-current');
  incoming.inert = false;
  refreshPlayback();
}

function manualSlide(step) {
  window.bsGoal?.('gallery_step');
  playing = false;
  changeSlide(step);
}

showcase.querySelector('.slide-prev').onclick = () => manualSlide(-1);
showcase.querySelector('.slide-next').onclick = () => manualSlide(1);
play.onclick = () => { playing = !playing; refreshPlayback(); };
showcase.addEventListener('keydown', event => {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  const focusedSlide = slides.includes(document.activeElement);
  manualSlide(event.key === 'ArrowRight' ? 1 : -1);
  if (focusedSlide) slides[current].focus({ preventScroll:true });
});
showcase.addEventListener('focusin', event => {
  if (slides.includes(event.target)) { playing = false; refreshPlayback(); }
});
const photos = showcase.querySelector('.slide-photos');
function updateOrbitCards() {
  slides.forEach((slide, index) => {
    const selected = index === current;
    for (const animation of slide.getAnimations()) animation.cancel();
    slide.inert = phone.matches && !selected;
    dots.children[index].setAttribute('aria-pressed', String(selected));
    slide.classList.toggle('is-current', selected);
    const action = selected ? 'Увеличить фото' : 'Вывести на передний план';
    slide.setAttribute('aria-label', action + ' — ' + slide.querySelector('img').alt);
  });
}
function buildDots() {
  dots.replaceChildren();
  slides.forEach((slide, index) => {
    const dot = document.createElement('button');
    dot.type = 'button';
    dot.setAttribute('aria-label', 'Фото ' + (index + 1) + ' из ' + slides.length + ': ' + slide.querySelector('img').alt);
    dot.setAttribute('aria-controls', 'slide-photos');
    dot.onclick = () => { if (index !== current) manualSlide(index - current); };
    dots.append(dot);
    slide.style.setProperty('--place', (360 * index / slides.length) + 'deg');
    slide.inert = false;
  });
  updateOrbitCards();
}
if (orbit) {
  buildDots();
  allSlides.forEach(slide => {
    slide.addEventListener('click', event => {
      const index = slides.indexOf(slide);
      if (index === current) return;
      event.stopImmediatePropagation();
      const distance = (index - current + slides.length) % slides.length;
      manualSlide(distance > slides.length / 2 ? distance - slides.length : distance);
    }, true);
  });
  updateOrbitCards();
  phone.addEventListener('change', updateOrbitCards);
  const filters = document.querySelectorAll('[data-category]');
  for (const filter of filters) filter.onclick = () => {
    releaseDrag();
    slides = allSlides.filter(slide => inCategory(slide, filter.dataset.category));
    for (const slide of allSlides) slide.hidden = !slides.includes(slide);
    for (const button of filters) button.setAttribute('aria-pressed', String(button === filter));
    current = orbitSteps = 0;
    photos.style.setProperty('--phase','0deg');
    buildDots();
    refreshPlayback();
  };
}
let suppressClickUntil = 0;
function releaseDrag() {
  for (const slide of slides) {
    slide.style.removeProperty('visibility');
    slide.style.removeProperty('transform');
  }
  gesture = null;
}
function finishDrag(cancelled, touch) {
  if (!gesture) return;
  const { start, offset, neighbor } = gesture;
  const dx = touch ? touch.clientX - start.clientX : 0;
  const dy = touch ? touch.clientY - start.clientY : 0;
  const threshold = Math.min(44, photos.clientWidth * .12);
  const commit = !cancelled && Math.abs(dx) > threshold && Math.abs(dx) > Math.abs(dy) * 1.2;
  releaseDrag();
  if (commit || neighbor) suppressClickUntil = performance.now() + 350;
  if (commit) {
    window.bsGoal?.('gallery_step');
    playing = false;
    changeSlide(dx < 0 ? 1 : -1, offset);
  } else {
    if (neighbor && offset) {
      const edge = offset < 0 ? 100 : -100;
      movePhoto(slides[current], offset, 0, 230);
      movePhoto(neighbor, edge + offset, edge, 230);
    }
    refreshPlayback();
  }
}
photos.addEventListener('touchstart', event => {
  if (event.touches.length !== 1) { finishDrag(true); return; }
  gesture = { start: event.touches[0], offset: 0, neighbor: null };
  clearTimeout(timer);
}, { passive:true });
photos.addEventListener('touchmove', event => {
  if (!gesture || !orbit || !phone.matches) return;
  const point = event.touches[0];
  const dx = point.clientX - gesture.start.clientX;
  const dy = point.clientY - gesture.start.clientY;
  if (!gesture.neighbor) {
    if (Math.abs(dx) < 6 || Math.abs(dx) <= Math.abs(dy) * 1.2) return;
    for (const slide of slides) for (const animation of slide.getAnimations()) animation.cancel();
  }
  const offset = Math.max(-100, Math.min(100, 100 * dx / photos.clientWidth));
  const step = dx < 0 ? 1 : -1;
  const neighbor = slides[(current + step + slides.length) % slides.length];
  if (gesture.neighbor && gesture.neighbor !== neighbor) {
    gesture.neighbor.style.removeProperty('visibility');
    gesture.neighbor.style.removeProperty('transform');
  }
  gesture.offset = offset;
  gesture.neighbor = neighbor;
  slides[current].style.transform = 'translateX(' + offset + '%)';
  neighbor.style.visibility = 'visible';
  neighbor.style.transform = 'translateX(' + (step * 100 + offset) + '%)';
}, { passive:true });
photos.addEventListener('touchcancel', () => finishDrag(true));
photos.addEventListener('touchend', event => finishDrag(false, event.changedTouches[0]), { passive:true });
photos.addEventListener('click', event => {
  if (performance.now() < suppressClickUntil) event.stopImmediatePropagation();
}, true);
new IntersectionObserver(([entry]) => {
  visible = entry.isIntersecting;
  refreshPlayback();
}).observe(photos);
document.addEventListener('visibilitychange', refreshPlayback);
new MutationObserver(refreshPlayback).observe(modal, { attributes:true, attributeFilter:['open'] });
motion.addEventListener('change', () => { if (motion.matches) playing = false; refreshPlayback(); });
refreshPlayback();

}
initGallery();

// An outbound click is a visit to the booking channel, not a confirmed booking.
document.addEventListener('click', (e) => {
  const link = e.target instanceof Element && e.target.closest('a[data-booking]');
  if (!link) return;
  document.dispatchEvent(new CustomEvent('beauty-scout:booking-click', {
    detail: { channel: link.dataset.booking, placement: link.dataset.placement }
  }));
});

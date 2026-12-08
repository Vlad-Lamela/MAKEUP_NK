(() => {
  'use strict';
  const host = 'https://makeup-nk.ru';
  if (location.origin !== host) return;
  const id = 114965075;
  const consentKey = 'bs_analytics_consent_v1';
  const goals = new Set(['booking_success','booking_open','booking_start','portfolio_view','photo_open','gallery_step','service_makeup','service_hair','service_course','contact_max','contact_telegram','contact_vk','contact_maps']);
  let consent, started = false, viewed = false;
  try { consent = localStorage.getItem(consentKey); } catch {}
  function start() {
    if (started || consent !== 'yes') return;
    started = true;
    window.ym = window.ym || function () { (window.ym.a = window.ym.a || []).push(arguments); };
    window.ym.l = Date.now();
    const tag = document.createElement('script');
    tag.src = 'https://mc.yandex.ru/metrika/tag.js?id=' + id;
    tag.async = true;
    tag.addEventListener('error', () => { started = false; delete window.ym; tag.remove(); }, {once:true});
    const clean = new URL(location.pathname, host);
    for (const [key,value] of new URLSearchParams(location.search)) {
      if (/^(yclid|utm_(source|medium|campaign|content|term))$/.test(key) && /^[A-Za-z0-9_.~|%-]{1,100}$/.test(value)) clean.searchParams.set(key,value);
    }
    let referrer = '';
    try { referrer = new URL(document.referrer).origin; } catch {}
    window.ym(id, 'init', {defer:true, webvisor:false, clickmap:false, trackLinks:false});
    window.ym(id, 'hit', clean.href, {referer:referrer});
    document.head.append(tag);
  }
  window.bsGoal = event => {
    if (consent !== 'yes' || !goals.has(event)) return;
    try {
      start();
      window.ym?.(id,'reachGoal','bs_'+event);
    } catch { /* Analytics cannot change the outcome of a booking. */ }
  };
  const banner = document.getElementById('analytics-choice');
  const options = document.getElementById('analytics-options');
  function portfolioVisible() {
    const block=document.getElementById('works-title');
    const bounds=block?.getBoundingClientRect();
    return bounds && bounds.top<innerHeight && bounds.bottom>0;
  }
  function countView() {
    if (consent==='yes' && !viewed) { viewed=true; window.bsGoal('portfolio_view'); }
  }
  function choose(value) {
    const wasEnabled = started;
    consent = value;
    let persisted=false;
    try { localStorage.setItem(consentKey,value); persisted=localStorage.getItem(consentKey)===value; } catch {}
    banner.hidden = true;
    if(value==='yes'){start();if(portfolioVisible())countView();}
    else if(wasEnabled) {
      window.ym?.(id,'destruct');
      started=false;
      if (persisted) location.reload();
    }
    options.focus({preventScroll:true});
  }
  banner.querySelector('[data-analytics-yes]').onclick=()=>choose('yes');
  banner.querySelector('[data-analytics-no]').onclick=()=>choose('no');
  options.onclick=()=>{banner.hidden=false;banner.querySelector('button').focus({preventScroll:true});};
  banner.hidden=consent==='yes'||consent==='no';
  if (consent==='yes') start();

  const title = document.getElementById('works-title');
  if (title && 'IntersectionObserver' in window) {
    const observer=new IntersectionObserver(entries=>{ if(entries.some(e=>e.isIntersecting)) countView(); });
    observer.observe(title);
  }
  document.addEventListener('click',e=>{
    const el=e.target.closest?.('a');
    if(!el)return;
    if(el.getAttribute('href')==='#booking')window.bsGoal('booking_open');
    const channel=el.dataset.booking;
    if(['max','telegram','vk'].includes(channel))window.bsGoal('contact_'+channel);
    if(el.hasAttribute('data-route'))window.bsGoal('contact_maps');
  });
  const form=document.getElementById('booking-form');
  let pendingStart=false;
  form.addEventListener('change',e=>{
    if(e.target.name==='channel'&&e.target.value&&consent==='yes'&&!pendingStart){
      pendingStart=true;window.bsGoal('booking_start');
    }
  });
})();

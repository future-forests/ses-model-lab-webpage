(function () {
  const data = JSON.parse(document.getElementById('content').textContent);

  // --- helpers ---
  const el = (tag, attrs = {}, children = []) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') n.className = v;
      else if (k === 'html') n.innerHTML = v;
      else n.setAttribute(k, v);
    }
    for (const c of [].concat(children)) {
      if (c == null) continue;
      n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    }
    return n;
  };
  const wrap = (children) => el('div', { class: 'wrap' }, children);
  const secId = (sec) => 'sec-' + String(sec.num).replace(/[^a-z0-9]/gi, '');

  // --- icons (simple line SVGs) ---
  const ICONS = {
    network: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="5" r="2.5"/><circle cx="5" cy="18" r="2.5"/><circle cx="19" cy="18" r="2.5"/><line x1="10.6" y1="7.1" x2="6.4" y2="15.9"/><line x1="13.4" y1="7.1" x2="17.6" y2="15.9"/><line x1="7.5" y1="18" x2="16.5" y2="18"/></svg>'
  };
  const iconEl = (name) => {
    const span = el('span', { class: 'icon', 'aria-hidden': 'true' });
    span.innerHTML = ICONS[name] || '';
    return span;
  };

  // Vertical list of external links, each ending in ↗
  const linkList = (links) => el('div', { class: 'group-links' }, links.map(l => {
    const a = el('a', { href: l.url, target: '_blank', rel: 'noopener' });
    a.append(l.text + ' ', el('span', { class: 'arr' }, '↗'));
    return a;
  }));

  // Collapsed "Read more" block for secondary text
  const moreToggle = (summary, children) => el('details', { class: 'more' }, [
    el('summary', {}, summary),
    el('div', { class: 'more-body' }, children)
  ]);

  // Labelled text blocks and lists inside a card
  const partNodes = (parts) => parts.flatMap(p => [
    el('span', { class: 'part-label' }, p.label),
    p.text ? el('p', { class: 'desc' }, p.text) : null,
    p.items ? el('ul', { class: 'part-list' }, p.items.map(t => el('li', {}, t))) : null
  ]).filter(Boolean);

  // --- calendar feed (.ics) ---
  // Times are compared and shown as "YYYYMMDDTHHMMSS" wall-clock strings in Freiburg time
  const berlinStamp = (date) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
    }).formatToParts(date).map(x => [x.type, x.value]));
    return p.year + p.month + p.day + 'T' + p.hour + p.minute + p.second;
  };
  const icsStamp = (v) => {
    if (/^\d{8}$/.test(v)) return v + 'T000000';  // all-day date
    if (/Z$/.test(v)) return berlinStamp(new Date(Date.UTC(+v.slice(0, 4), v.slice(4, 6) - 1, +v.slice(6, 8),
      +v.slice(9, 11), +v.slice(11, 13), +v.slice(13, 15))));  // UTC
    return v.slice(0, 15);  // TZID=Europe/Berlin
  };
  const parseIcs = (text) => {
    const unescape = (s) => s.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');
    const events = [];
    let ev = null;
    // Unfold continuation lines, then read VEVENT properties
    text.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '').split('\n').forEach(line => {
      if (line === 'BEGIN:VEVENT') ev = {};
      else if (line === 'END:VEVENT') { if (ev && ev.start) events.push(ev); ev = null; }
      else if (ev) {
        const i = line.indexOf(':');
        if (i < 0) return;
        const [name, ...params] = line.slice(0, i).split(';');
        const value = line.slice(i + 1);
        if (name === 'DTSTART') { ev.start = icsStamp(value); ev.allDay = params.includes('VALUE=DATE'); }
        else if (name === 'DTEND') ev.end = icsStamp(value);
        else if (name === 'SUMMARY') ev.title = unescape(value);
        else if (name === 'LOCATION') ev.location = unescape(value);
        else if (name === 'DESCRIPTION') ev.desc = unescape(value);
        else if (name === 'RRULE') ev.rrule = Object.fromEntries(value.split(';').map(kv => kv.split('=')));
        else if (name === 'EXDATE') (ev.exdates = ev.exdates || []).push(...value.split(',').map(icsStamp));
      }
    });
    return events.flatMap(expandRepeats).sort((a, b) => a.start.localeCompare(b.start));
  };

  // Daily/weekly repeating events (RRULE with optional INTERVAL, UNTIL, COUNT; EXDATE skips a date),
  // expanded up to 10 weeks ahead. Weekly repeats fall on the weekday of DTSTART.
  const shiftDays = (s, n) => {
    const d = new Date(Date.UTC(+s.slice(0, 4), s.slice(4, 6) - 1, +s.slice(6, 8) + n));
    return d.toISOString().slice(0, 10).replace(/-/g, '') + s.slice(8);
  };
  const expandRepeats = (ev) => {
    const r = ev.rrule;
    if (!r || !['DAILY', 'WEEKLY'].includes(r.FREQ)) return [ev];
    const step = (r.FREQ === 'WEEKLY' ? 7 : 1) * (+r.INTERVAL || 1);
    const horizon = shiftDays(berlinStamp(new Date()), 70);
    const until = r.UNTIL ? icsStamp(r.UNTIL) : null;
    const skip = new Set((ev.exdates || []).map(s => s.slice(0, 8)));
    const out = [];
    for (let i = 0; ; i++) {
      const start = shiftDays(ev.start, i * step);
      if (start > horizon || (until && start > until) || (r.COUNT && i >= +r.COUNT)) break;
      if (!skip.has(start.slice(0, 8))) out.push(Object.assign({}, ev, { start, end: ev.end && shiftDays(ev.end, i * step) }));
    }
    return out;
  };

  // Loaded once, shared by the calendar list and the cards; falls back to the published feed when opened from disk
  const calSec = data.sections.find(s => s.type === 'calendar');
  const fetchText = (url) => fetch(url).then(r => { if (!r.ok) throw new Error(r.status); return r.text(); });
  const calendarFeed = fetchText(calSec.feed).then(t => ({ events: parseIcs(t), published: false }))
    .catch(() => fetchText(calSec.feedUrl).then(t => ({ events: parseIcs(t), published: true })));

  const hhmm = (s) => s.slice(9, 11) + ':' + s.slice(11, 13);
  const stampDay = (s) => new Date(Date.UTC(+s.slice(0, 4), s.slice(4, 6) - 1, +s.slice(6, 8)));
  // "Tue 1 December 2026 · 11:00"; year: true, false or 'auto' (only when not this year)
  const eventWhen = (e, { weekday = false, year = true } = {}) => {
    const d = stampDay(e.start);
    if (year === 'auto') year = e.start.slice(0, 4) !== berlinStamp(new Date()).slice(0, 4);
    const fmt = (o) => d.toLocaleDateString('en-GB', Object.assign({ timeZone: 'UTC' }, o));
    const date = [
      weekday ? fmt({ weekday: 'short' }) : null,
      fmt({ day: 'numeric' }),
      fmt({ month: 'long' }),
      year ? fmt({ year: 'numeric' }) : null
    ].filter(Boolean).join(' ');
    return e.allDay ? date : date + ' · ' + hhmm(e.start);
  };

  // Next event whose title contains the keyword, ignoring case, accents and punctuation ("Café" matches "Cafe")
  const fold = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const nextEvent = (events, keyword) => {
    const key = fold(keyword), now = berlinStamp(new Date());
    return events.find(e => (e.end || e.start) >= now && fold(e.title || '').includes(key));
  };

  // Fills a card's date line, venue (event location, if given) and topic from its next event
  const fillFromCalendar = (keyword, { line, label, none, opts, venue, topic }) => {
    line.textContent = label + ' …';
    calendarFeed.then(({ events }) => {
      const e = nextEvent(events, keyword);
      if (!e) { line.textContent = none; return; }
      line.textContent = label + ' ' + eventWhen(e, opts);
      if (e.location) { venue.textContent = e.location; venue.hidden = false; }
      // Topic: the part of the title after the colon, then the event description
      const colon = (e.title || '').indexOf(':');
      const subject = colon >= 0 ? e.title.slice(colon + 1).trim() : '';
      const nodes = subject ? ['Topic: ', el('strong', {}, subject)] : [];
      (e.desc || '').split('\n').filter(s => s.trim()).forEach(s => {
        if (nodes.length) nodes.push(el('br'));
        nodes.push(s);
      });
      if (nodes.length) { topic.replaceChildren(...nodes); topic.hidden = false; }
    }, () => {
      line.replaceChildren(label + ' see the ', el('a', { href: '#' + secId(calSec) }, 'calendar'));
    });
  };

  // Events of a recurring format (e.g. Model Lab Café): their description (abstract, speaker bio)
  // is shown on that format's card, not in the calendar list
  const recurringKeys = data.sections.filter(s => s.type === 'cards')
    .flatMap(s => s.cards || []).filter(c => c.calendar).map(c => fold(c.calendar));
  const isRecurring = (e) => recurringKeys.some(k => fold(e.title || '').includes(k));

  const calendarBody = (sec) => {
    const show = sec.show || 6;
    const list = el('div', { class: 'cal-list' }, el('p', { class: 'cal-empty' }, 'Loading dates…'));
    const render = (events) => {
      const now = berlinStamp(new Date());
      const upcoming = events.filter(e => (e.end || e.start) >= now);
      const nodes = [];
      let month = '';
      upcoming.forEach((e, i) => {
        const day = stampDay(e.start);
        const extra = i >= show ? ' is-extra' : '';
        const m = day.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
        if (m !== month) { month = m; nodes.push(el('h3', { class: 'cal-month' + extra }, m)); }
        const sameDay = e.end && e.end.slice(0, 8) === e.start.slice(0, 8);
        const time = e.allDay ? 'All day' : hhmm(e.start) + (sameDay ? '–' + hhmm(e.end) : '');
        nodes.push(el('div', { class: 'cal-row' + extra, 'data-when': eventWhen(e, { weekday: true }) }, [
          el('div', { class: 'cal-date' }, [
            el('span', { class: 'cal-wd' }, day.toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' })),
            el('span', { class: 'cal-day' }, String(day.getUTCDate()))
          ]),
          el('div', {}, [
            el('p', { class: 'cal-when' }, [time, e.location].filter(Boolean).join(' · ')),
            el('p', { class: 'cal-title' }, e.title || ''),
            e.desc && !isRecurring(e) ? el('p', { class: 'cal-desc' }, e.desc) : null
          ])
        ]));
      });
      if (!upcoming.length) nodes.push(el('p', { class: 'cal-empty' }, 'No upcoming dates in the calendar right now.'));
      if (upcoming.length > show) {
        const label = 'Show all ' + upcoming.length + ' upcoming dates';
        const btn = el('button', { type: 'button', class: 'cal-toggle' }, label);
        btn.addEventListener('click', () => {
          btn.textContent = list.classList.toggle('show-all') ? 'Show fewer' : label;
        });
        nodes.push(btn);
      }
      list.replaceChildren(...nodes);
    };
    calendarFeed
      .then(({ events, published }) => {
        render(events);
        // Opened straight from disk, browsers refuse to read the local file: the published feed was used
        if (published) list.prepend(el('p', { class: 'cal-note' },
          'Opened from your computer, so this list shows the last published calendar, not your local edits. Your edits appear here once they are published.'));
      })
      .catch(() => list.replaceChildren(el('p', { class: 'cal-empty' },
        'The dates could not be loaded here. Download the calendar or subscribe below.')));

    const subscribe = el('a', { class: 'cta', href: sec.feedUrl.replace(/^https?:/, 'webcal:') });
    subscribe.append('Subscribe to the calendar ', el('span', { class: 'arr' }, '↗'));
    const copy = el('button', { type: 'button', class: 'cal-link' }, 'Copy link');
    copy.addEventListener('click', () => {
      const ask = () => window.prompt('Calendar link:', sec.feedUrl);
      if (!navigator.clipboard) return ask();
      navigator.clipboard.writeText(sec.feedUrl).then(() => {
        copy.textContent = 'Link copied';
        setTimeout(() => { copy.textContent = 'Copy link'; }, 2000);
      }, ask);
    });
    const howto = el('details', { class: 'more' }, [
      el('summary', {}, 'How to subscribe in your calendar app'),
      el('div', { class: 'more-body' }, [
        el('ul', { class: 'cal-howto' }, (sec.howto || []).map(h => el('li', {}, [el('strong', {}, h.client + ': '), h.steps]))),
        el('p', {}, ['Calendar link: ', el('code', {}, sec.feedUrl)]),
        sec.howtoNote ? el('p', {}, sec.howtoNote) : null
      ])
    ]);
    return el('div', { class: 'cal' }, [
      list,
      el('div', { class: 'cal-subscribe' }, [
        el('div', { class: 'cal-actions' }, [
          subscribe,
          copy,
          el('a', { class: 'cal-link', href: sec.feed, download: '' }, 'Download .ics')
        ]),
        howto
      ])
    ]);
  };

  // --- logos: each is a mask filled with the text colour, so it can turn yellow on hover ---
  const logoLink = (name, href, src, label) => el('a', { class: 'logo logo-' + name, href, 'aria-label': label, style: '--logo: url("' + src + '")' });
  const uniLogo = () => logoLink('uni', 'https://uni-freiburg.de/', data.brand.uniLogo, 'Universität Freiburg');

  // --- header: university logo, Future Forests logo below it ---
  document.querySelector('.brand .wrap').prepend(el('div', { class: 'brand-logos' }, [
    uniLogo(),
    logoLink('fufo', 'https://uni-freiburg.de/futureforests/', data.brand.fufoLogo, 'Future Forests')
  ]));

  // --- hero ---
  const app = document.getElementById('app');
  const hero = el('section', { class: 'hero' }, [
    wrap([
      el('div', { class: 'hero-text' }, [
        el('h1', {}, [
          data.brand.logo ? el('img', { src: data.brand.logo, alt: '' }) : null,
          data.brand.mark
        ]),
        data.hero.lede ? el('p', { class: 'hero-lede' }, data.hero.lede) : null
      ]),
      data.hero.role ? (function () {
        const ul = el('ul');
        (data.hero.role.items || []).forEach(item => {
          const li = el('li', {}, [el('span', { class: 'role-label' }, item.label)]);
          if (item.text) li.append(' \u2014 ' + item.text);
          ul.appendChild(li);
        });
        return el('div', { class: 'hero-role' }, [
          data.hero.role.title ? el('h2', {}, data.hero.role.title) : null,
          ul
        ]);
      })() : null
    ])
  ]);
  app.appendChild(hero);

  // --- sections ---
  data.sections.forEach(sec => {
    const head = el('div', { class: 'section-head' }, [
      el('span', { class: 'section-eyebrow' }, sec.eyebrow),
      el('h2', {}, sec.title),
      sec.lede ? el('p', { class: 'lede' }, [
        sec.lede,
        sec.ledeBold ? el('strong', {}, sec.ledeBold) : null
      ]) : null
    ]);

    let body;

    if (sec.type === 'cards') {
      const grid = el('div', { class: 'cards' });
      sec.cards.forEach(c => {
        const card = el('div', { class: 'card' });
        if (c.logo) card.appendChild(el('img', { class: 'card-logo', src: c.logo, alt: '' }));
        else if (c.icon) card.appendChild(iconEl(c.icon));
        if (c.stage) card.appendChild(el('p', { class: 'stage' }, c.stage));
        card.appendChild(el('h3', {}, c.title));
        if (c.desc) card.appendChild(el('p', { class: 'desc' }, c.desc));
        if (c.meta) card.appendChild(el('p', { class: 'meta' }, c.meta));
        const venue = el('p', { class: 'venue' }, c.venue || '');
        venue.hidden = !c.venue;
        const next = c.calendar ? el('p', { class: 'next' }) : null;
        const topic = c.calendar ? el('p', { class: 'upcoming', hidden: '' }) : null;
        if (c.calendar) fillFromCalendar(c.calendar, { line: next, label: 'Next:', none: 'Next date to be announced', opts: { year: 'auto' }, venue, topic });
        if (next) card.appendChild(next);
        card.appendChild(venue);
        if (c.mode) card.appendChild(el('p', { class: 'mode' }, c.mode));
        if (c.zoom) {
          const z = el('a', { class: 'zoom-link', href: c.zoom, target: '_blank', rel: 'noopener' });
          z.append('Join on Zoom ', el('span', { class: 'arr' }, '↗'));
          card.appendChild(z);
        }
        if (topic) card.appendChild(topic);
        if (c.update) {
          const box = el('div', { class: 'update' });
          if (c.update.label) box.appendChild(el('span', { class: 'update-label' }, c.update.label));
          if (c.update.title) box.appendChild(el('h4', {}, c.update.title));
          if (c.update.body) box.appendChild(moreToggle('Read more', c.update.body.map(t => el('p', {}, t))));
          card.appendChild(box);
        }
        grid.appendChild(card);
      });
      body = grid;
    } else if (sec.type === 'course') {
      const card = el('div', { class: 'info-card' });
      if (sec.cta) {
        const cta = el('a', { class: 'cta', href: sec.cta.url });
        cta.append(sec.cta.text + ' ', el('span', { class: 'arr' }, '\u2197'));
        card.appendChild(cta);
      }
      body = el('div', {}, [
        el('div', { class: 'prose' }, (sec.intro || []).map(t => el('p', {}, t))),
        card
      ]);
    } else if (sec.type === 'links') {
      const colClass = sec.columns === 3 ? ' three' : (sec.columns === 2 ? ' two' : '');
      const grid = el('div', { class: 'cards' + colClass });
      // In a row with screenshots, an icon becomes a tile of the same size
      const hasShots = sec.cards.some(c => c.shot);
      sec.cards.forEach(c => {
        const pending = !c.url;
        const attrs = { class: 'card link-card' + (pending ? ' is-pending' : '') };
        if (!pending) {
          attrs.href = c.url;
          if (c.external) Object.assign(attrs, { target: '_blank', rel: 'noopener' });
        }
        const card = el(pending ? 'div' : 'a', attrs);
        if (c.shot) card.appendChild(el('img', { class: 'thumb', src: c.shot, alt: '', loading: 'lazy' }));
        else if (c.emoji) {
          card.appendChild(el('span', { class: 'thumb-icon thumb-emoji', 'aria-hidden': 'true' }, c.emoji));
        } else if (c.icon && hasShots) {
          const tile = el('span', { class: 'thumb-icon', 'aria-hidden': 'true' });
          tile.innerHTML = ICONS[c.icon] || '';
          card.appendChild(tile);
        } else if (c.icon) card.appendChild(iconEl(c.icon));
        if (c.stage) card.appendChild(el('p', { class: 'stage' }, c.stage));
        card.appendChild(el('h3', {}, c.title));
        if (c.desc) card.appendChild(el('p', { class: 'desc' }, c.desc));
        if (!pending) card.appendChild(el('p', { class: 'go' }, [c.action || 'Open', el('span', { class: 'arr' }, c.external ? '↗' : '→')]));
        else if (c.action) card.appendChild(el('p', { class: 'go' }, c.action));
        grid.appendChild(card);
      });
      body = el('div', {}, [
        grid,
        sec.note ? el('p', { class: 'section-note' }, sec.note) : null
      ]);
    } else if (sec.type === 'groups') {
      let intro = null;
      if (sec.intro) {
        const cta = el('a', { class: 'cta', href: sec.intro.cta.url, target: '_blank', rel: 'noopener' });
        cta.append(sec.intro.cta.text + ' ', el('span', { class: 'arr' }, '\u2197'));
        intro = el('div', { class: 'group-intro' }, [
          el('div', { class: 'group-intro-text' }, [
            el('h3', {}, sec.intro.title),
            sec.intro.text ? el('p', {}, sec.intro.text) : null
          ]),
          cta
        ]);
      }
      const grid = el('div', { class: 'cards' });
      (sec.groups || []).forEach(g => {
        const card = el('div', { class: 'card' });
        const status = g.calendar ? el('p', { class: 'next' }) : (g.status ? el('p', { class: 'next' }, g.status) : null);
        const venue = el('p', { class: 'venue' }, g.venue || '');
        venue.hidden = !g.venue;
        const topic = g.calendar ? el('p', { class: 'upcoming', hidden: '' }) : null;
        if (g.calendar) fillFromCalendar(g.calendar, { line: status, label: 'Next meeting ·', none: 'Next meeting to be announced', opts: { weekday: true }, venue, topic });
        if (status) card.appendChild(status);
        card.appendChild(el('h3', {}, g.title));
        if (g.people) card.appendChild(el('p', { class: 'people' }, g.people));
        card.appendChild(venue);
        if (topic) card.appendChild(topic);
        [].concat(g.text || []).forEach(t => card.appendChild(el('p', { class: 'desc' }, t)));
        partNodes(g.parts || []).forEach(n => card.appendChild(n));
        if (g.highlight) {
          const h = g.highlight;
          const box = el('div', { class: 'update' });
          if (h.label) box.appendChild(el('span', { class: 'update-label' }, h.label));
          if (h.title) box.appendChild(el('h4', {}, h.title));
          if (h.items) box.appendChild(el('ul', { class: 'part-list' }, h.items.map(t => el('li', {}, t))));
          if (h.links) box.appendChild(linkList(h.links));
          card.appendChild(box);
        }
        if (g.details) card.appendChild(moreToggle(g.details.summary, partNodes(g.details.parts || [])));
        if (g.links && g.links.length) card.appendChild(linkList(g.links));
        grid.appendChild(card);
      });
      body = el('div', {}, [intro, grid]);
    } else if (sec.type === 'calendar') {
      body = calendarBody(sec);
    } else if (sec.type === 'contact') {
      const left = el('div', {}, [
        (function () {
          const cta = el('a', { class: 'cta', href: sec.matrix.url });
          cta.append(sec.matrix.text + ' ', el('span', { class: 'arr' }, '↗'));
          return cta;
        })(),
        el('p', { class: 'contact-note' }, sec.matrix.note)
      ]);
      const dl = el('dl');
      dl.appendChild(el('dt', {}, 'Email'));
      sec.emails.forEach(e => {
        const dd = el('dd');
        dd.appendChild(el('a', { href: 'mailto:' + e }, e));
        dl.appendChild(dd);
      });
      dl.appendChild(el('dt', {}, 'Address'));
      sec.addresses.forEach(a => dl.appendChild(el('dd', {}, a)));
      const right = el('div', { class: 'contact-list' }, dl);
      body = el('div', { class: 'contact-grid' }, [left, right]);
    }

    const section = el('section', { class: 'block', id: secId(sec) }, [wrap([head, body])]);
    app.appendChild(section);
  });

  // --- section nav, in the bar under the header ---
  const nav = el('nav', { class: 'sitenav', 'aria-label': 'Sections' });
  const navList = el('ul');
  const navLinks = data.sections.map(sec => {
    const a = el('a', { href: '#' + secId(sec) }, sec.nav || sec.eyebrow);
    a.addEventListener('click', (e) => {
      const target = document.getElementById(secId(sec));
      if (!target) return;
      e.preventDefault();
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      history.replaceState(null, '', '#' + secId(sec));
    });
    navList.appendChild(el('li', {}, a));
    return a;
  });
  nav.appendChild(navList);
  document.querySelector('.navbar .wrap').appendChild(nav);

  // Highlight the section currently occupying the top of the viewport
  const sections = data.sections.map(sec => document.getElementById(secId(sec)));
  const setActive = () => {
    let current = -1;
    sections.forEach((s, i) => {
      if (s && s.getBoundingClientRect().top <= 120) current = i;
    });
    if (window.innerHeight + window.scrollY >= document.body.scrollHeight - 4) {
      current = sections.length - 1;
    }
    navLinks.forEach((a, i) => a.classList.toggle('is-active', i === current));
    const active = navLinks[current];
    if (active && navList.scrollWidth > navList.clientWidth) {
      const l = active.offsetLeft, r = l + active.offsetWidth;
      if (l < navList.scrollLeft) navList.scrollLeft = l - 8;
      else if (r > navList.scrollLeft + navList.clientWidth) navList.scrollLeft = r - navList.clientWidth + 8;
    }
  };

  let ticking = false;
  const onScroll = () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => { setActive(); ticking = false; });
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll);
  onScroll();

  // --- search: cards, calendar dates and section text on this page ---
  const search = document.querySelector('dialog.search');
  const searchInput = search.querySelector('input');
  const searchCount = search.querySelector('.search-count');
  const searchResults = search.querySelector('.search-results');
  // A section's heading and each of its cards or dates; a section without cards is one result
  const searchUnits = () => [...document.querySelectorAll('#app .block')].flatMap(block => {
    const items = [...block.querySelectorAll('.card, .group-intro, .cal-row')];
    return items.length ? [block.querySelector('.section-head'), ...items] : [block];
  });
  // Scrolls to a result, showing it first if it is behind "Show all" or "Read more"
  const reveal = (unit, words) => {
    search.close();
    const list = unit.closest('.cal-list');
    if (unit.classList.contains('is-extra') && !list.classList.contains('show-all')) list.querySelector('.cal-toggle').click();
    unit.querySelectorAll('details').forEach(d => { if (words.some(w => fold(d.textContent).includes(w))) d.open = true; });
    unit.scrollIntoView({ behavior: 'smooth', block: 'center' });
    unit.classList.add('is-found');
    setTimeout(() => unit.classList.remove('is-found'), 2000);
  };
  const runSearch = () => {
    const query = searchInput.value.trim();
    const words = query.split(/\s+/).map(fold).filter(Boolean);
    // Cards and sections first, then calendar dates, each in page order
    const hits = words.length ? searchUnits().filter(u => words.every(w => fold(u.textContent).includes(w)))
      .sort((a, b) => a.classList.contains('cal-row') - b.classList.contains('cal-row')) : [];
    searchCount.textContent = !words.length ? '' : hits.length ? hits.length + (hits.length === 1 ? ' result' : ' results') : 'No results for “' + query + '”';
    searchResults.replaceChildren(...hits.map(unit => {
      const title = unit.querySelector('.cal-title, h3, h2');
      const match = [...unit.querySelectorAll('p, li, dd')].find(p => !p.contains(title) && words.some(w => fold(p.textContent).includes(w)));
      const text = match ? match.textContent.trim() : '';
      const hit = el('button', { type: 'button', class: 'search-hit' }, [
        el('span', { class: 'search-title' }, title.textContent),
        el('span', { class: 'search-meta' }, [unit.closest('.block').querySelector('.section-eyebrow').textContent, unit.dataset.when].filter(Boolean).join(' · ')),
        text ? el('span', { class: 'search-snippet' }, text.length > 160 ? text.slice(0, 157) + '…' : text) : null
      ]);
      hit.addEventListener('click', () => reveal(unit, words));
      return el('li', {}, hit);
    }));
  };
  searchInput.addEventListener('input', runSearch);
  // Enter opens the first result
  search.querySelector('form').addEventListener('submit', (e) => {
    e.preventDefault();
    const first = searchResults.querySelector('.search-hit');
    if (first) first.click();
  });
  document.querySelector('.search-open').addEventListener('click', () => {
    search.showModal();
    searchInput.focus();
    searchInput.select();
    runSearch();
  });
  search.querySelector('.search-close').addEventListener('click', () => search.close());
  // A click outside the panel lands on the dialog itself
  search.addEventListener('click', (e) => { if (e.target === search) search.close(); });

  // --- footer: links, cluster name, university logo ---
  document.querySelector('footer.site .wrap').append(
    el('ul', { class: 'footer-links' }, data.footer.links.map(l => el('li', {}, el('a', { href: l.url }, l.text)))),
    el('p', { class: 'footer-title' }, data.footer.title),
    uniLogo()
  );

  // --- theme toggle ---
  document.querySelector('.theme-toggle').addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('theme', next);
  });
})();

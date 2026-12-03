/* The customer's answer page: /a/<secret link>.
   No account. Everything the rep wrote is shown with textContent, never as
   HTML. Typed answers are kept on this device as they go, so closing the tab
   by accident loses nothing. */
(function () {
  var token = location.pathname.split('/').filter(Boolean)[1] || '';
  var API = '/api/assess/' + encodeURIComponent(token);
  var KEY = 'gomichi-answers-' + token;
  var app = document.getElementById('app');
  var answers = {};

  function el(tag, attrs, kids) {
    var e = document.createElement(tag);
    for (var k in attrs || {}) {
      if (k === 'text') e.textContent = attrs[k];
      else if (k === 'class') e.className = attrs[k];
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), attrs[k]);
      else e.setAttribute(k, attrs[k]);
    }
    (kids || []).forEach(function (c) { if (c) e.appendChild(c); });
    return e;
  }
  function set(id, text) { document.getElementById(id).textContent = text; }
  function keep() { try { localStorage.setItem(KEY, JSON.stringify(answers)); } catch (e) { /* storage refused: fine */ } }
  function restore() { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { return {}; } }
  function forget() { try { localStorage.removeItem(KEY); } catch (e) { /* nothing to forget */ } }

  function message(title, text, tick) {
    app.innerHTML = '';
    app.appendChild(el('div', { class: 'card' }, [el('div', { class: 'done' }, [
      tick ? el('div', { class: 'tick', 'aria-hidden': 'true', text: '✓' }) : null,
      el('h2', { text: title }), el('p', { text: text }),
    ])]));
  }

  function render(d) {
    var rep = d.rep_name || 'Your sales rep';
    var first = d.rep_first_name || rep;
    set('from', 'From ' + rep);
    document.title = 'A few quick questions from ' + rep;
    set('foot', 'Your answers go only to ' + rep + '. Sent with GoMichi.');
    if (d.answered) { set('sub', ''); return message('Thank you!', 'Your answers were already sent to ' + first + '.', true); }
    if (d.expired) { set('sub', ''); return message('This link has expired', 'Please ask ' + first + ' for a new one.'); }

    var n = d.questions.length;
    set('ttl', (d.client_first_name ? 'Hi ' + d.client_first_name + ', a' : 'A') + ' few quick questions');
    set('sub', first + ' would like to understand what you need, so the options you get are the right ones. '
      + n + ' short question' + (n === 1 ? '' : 's') + ', about ' + Math.max(1, Math.round(n * 0.4)) + ' minutes. Answer as many as you like.');

    answers = restore();
    var form = el('form', { class: 'card', novalidate: 'novalidate' });
    d.questions.forEach(function (q, i) {
      var id = 'q-' + i;
      var wrap = el('div', { class: 'q' });
      if (q.kind === 'text') {
        wrap.appendChild(el('label', { class: 'qt', for: id }, [el('span', { class: 'num', text: (i + 1) + '.' }), document.createTextNode(q.text)]));
        var t = el('textarea', { id: id, rows: '3', maxlength: '3000' });
        t.value = typeof answers[q.id] === 'string' ? answers[q.id] : '';
        t.addEventListener('input', function () { answers[q.id] = t.value; keep(); });
        wrap.appendChild(t);
      } else {
        var labelId = id + '-label';
        wrap.appendChild(el('div', { class: 'qt', id: labelId }, [el('span', { class: 'num', text: (i + 1) + '.' }), document.createTextNode(q.text),
          el('span', { class: 'hint', text: q.multi ? 'Pick any that apply' : 'Pick one' })]));
        var opts = el('div', { class: 'opts' + (q.multi ? ' multi' : ''), role: 'group', 'aria-labelledby': labelId });
        var picked = function (o) { var v = answers[q.id]; return q.multi ? Array.isArray(v) && v.indexOf(o) >= 0 : v === o; };
        q.options.forEach(function (o) {
          var b = el('button', { type: 'button', class: 'opt', 'aria-pressed': String(picked(o)) }, [el('span', { class: 'box', 'aria-hidden': 'true' }), el('span', { text: o })]);
          b.addEventListener('click', function () {
            if (q.multi) {
              var cur = Array.isArray(answers[q.id]) ? answers[q.id].slice() : [];
              var at = cur.indexOf(o);
              if (at >= 0) cur.splice(at, 1); else cur.push(o);
              answers[q.id] = cur;
            } else {
              answers[q.id] = answers[q.id] === o ? null : o;
            }
            keep();
            Array.prototype.forEach.call(opts.children, function (c, k) { c.setAttribute('aria-pressed', String(picked(q.options[k]))); });
          });
          opts.appendChild(b);
        });
        wrap.appendChild(opts);
      }
      form.appendChild(wrap);
    });
    var err = el('div', { class: 'err', role: 'alert', hidden: 'hidden' });
    var btn = el('button', { type: 'submit', class: 'btn', text: 'Send my answers to ' + first });
    form.appendChild(err);
    form.appendChild(btn);
    form.appendChild(el('p', { class: 'saved', text: 'Your answers are saved on this device as you type, so you can come back to finish.' }));
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var clean = {};
      for (var k in answers) {
        var v = answers[k];
        if (Array.isArray(v) ? v.length : v && String(v).trim()) clean[k] = v;
      }
      if (!Object.keys(clean).length) { err.textContent = 'Please answer at least one question.'; err.hidden = false; return; }
      btn.disabled = true; btn.textContent = 'Sending…'; err.hidden = true;
      fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ answers: clean }) })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (b) { return { ok: r.ok, status: r.status, b: b }; }); })
        .then(function (r) {
          if (r.ok || r.status === 409) {
            forget();
            set('sub', '');
            window.scrollTo(0, 0);
            return message('Thank you!', 'Your answers are on their way to ' + first + '.', true);
          }
          err.textContent = r.b.error || 'That didn’t send. Please try again.'; err.hidden = false;
          btn.disabled = false; btn.textContent = 'Send my answers to ' + first;
        })
        .catch(function () {
          err.textContent = 'That didn’t send. Check your connection and try again. Your answers are still here.'; err.hidden = false;
          btn.disabled = false; btn.textContent = 'Send my answers to ' + first;
        });
    });
    app.innerHTML = '';
    app.appendChild(form);
  }

  fetch(API).then(function (r) { return r.json().then(function (b) { return { ok: r.ok, b: b }; }); })
    .then(function (r) {
      if (!r.ok) { set('sub', ''); return message('This link isn’t working', r.b.error || 'Please ask for a new one.'); }
      render(r.b);
    })
    .catch(function () { message('Can’t load the questions', 'Check your connection and refresh this page.'); });
})();

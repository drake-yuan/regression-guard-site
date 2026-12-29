/* ==========================================================================
   Regression Guard - site interactions (no dependencies, no build, one file)

   1) Sticky nav darkens after 8px of scroll
   2) Mobile menu (aria-expanded / Esc / outside click / link click closes it)
   3) Product demo tabs (click + arrow keys + Home/End, roving tabindex)
   4) FAQ accordion (only one panel open at a time)
   5) Active-section nav highlight (IntersectionObserver, silently skipped
      when unsupported)
   6) Copy buttons on documentation snippets
   7) Sidebar table-of-contents highlight on long pages (security & privacy)

   Demo copy (RG_DEMO) lives here rather than in the templates: the markup in
   the templates is a static fallback for JS-disabled browsers, while the
   runtime source of truth is this file. Keeping both in one place avoids two
   half-updated copies.
   ========================================================================== */


var RG_DEMO = {
  "en": {
    "understand": {
      "eyebrow": "Change context",
      "title": "Read the change before running anything.",
      "description": "The request, the agent's summary and the diff are captured together with the project context, so verification is anchored to the change that actually happened.",
      "outputTitle": "CHANGE CONTEXT",
      "foot": "Illustrative output · not a customer run",
      "points": [
        "You state the goal; the agent's summary and the diff come with it.",
        "The code version and project context are recorded, not guessed.",
        "What nobody has checked yet is written down as a gap."
      ],
      "output": "<span class=\"c-mut\">Goal:</span>\n<span class=\"c-blue\">Let eligible users claim a coupon</span>\n\n<span class=\"c-mut\">Agent summary</span>\n<span class=\"c-green\">+</span> Added coupon claim endpoint\n\n<span class=\"c-mut\">Diff</span>\n<span class=\"c-blue\">3 files · src/services/coupon.ts</span>\n\n<span class=\"c-mut\">Code version</span>\n<span class=\"c-blue\">head a1b2c3d (recorded with the run)</span>\n\n<span class=\"c-mut\">Declared gap</span>\n<span class=\"c-amber\">?</span> Inventory side effects not yet checked"
    },
    "reuse": {
      "eyebrow": "Impact & reuse",
      "title": "Match the change to checks you already approved.",
      "description": "Approved check assets that this change could affect are selected for the run. Where no approved check exists, the gap is named instead of implying protection.",
      "outputTitle": "IMPACT TO SELECTED CHECKS",
      "foot": "Illustrative data · unverified scope is stated, not hidden",
      "points": [
        "Approved assets carry a version and a human decision.",
        "Only checks the change can affect are selected.",
        "A missing check is a gap, not a silent pass."
      ],
      "output": "<span class=\"c-mut\">Selected</span>\n<span class=\"c-green\">+</span> inventory.stock-unchanged <span class=\"c-mut\">v2 · approved</span>\n<span class=\"c-green\">+</span> checkout.flow-baseline <span class=\"c-mut\">v1 · approved</span>\n\n<span class=\"c-mut\">Candidate</span>\n<span class=\"c-amber\">~</span> coupon.claim <span class=\"c-mut\">new · needs your decision</span>\n\n<span class=\"c-mut\">Gap</span>\n<span class=\"c-red\">!</span> Refund flow has no approved check\n\n<span class=\"c-mut\">Not claimed:</span>\n<span class=\"c-amber\">the gap is not covered by a nearby test</span>"
    },
    "evidence": {
      "eyebrow": "Verification run",
      "title": "One run, one verdict, evidence attached.",
      "description": "Selected checks execute against the recorded version. The verdict comes from the kernel over collected evidence — never from a run status and never from a model.",
      "outputTitle": "RUN TO VERDICT",
      "foot": "Illustrative data · a finished run is not a pass",
      "points": [
        "Each check records the observation it actually made.",
        "The verdict names the violated expectation and its evidence.",
        "Refused, incomplete or unverifiable execution is not FAIL."
      ],
      "output": "<span class=\"c-mut\">Run</span>\n<span class=\"c-blue\">RUN demo · 2 checks executed</span>\n\n<span class=\"c-mut\">Check results</span>\n<span class=\"c-green\">pass</span> checkout.flow-baseline\n<span class=\"c-red\">fail</span> inventory.stock-unchanged\n\n<span class=\"c-mut\">Verdict:</span>\n<span class=\"c-red\">FAIL</span> stock changed 12 → 10 on claim\n\n<span class=\"c-mut\">Evidence</span>\n<span class=\"c-blue\">observation + assertion bound to a1b2c3d</span>\n\n<span class=\"c-mut\">Status vs verdict:</span>\n<span class=\"c-amber\">COMPLETED means it ran, not that it passed</span>"
    }
  },
  "zh": {
    "understand": {
      "eyebrow": "变更上下文",
      "title": "先读清变更，再运行任何东西。",
      "description": "诉求、Agent 的改动说明、diff 与项目上下文一起被采集，验证因此锚定在实际发生的那次变更上。",
      "outputTitle": "变更上下文",
      "foot": "示例输出 · 不是客户运行结果",
      "points": [
        "你说清目标；改动说明与 diff 跟着一起进来。",
        "代码版本与项目上下文被记录，而不是猜。",
        "还没人检查过的部分，会明确写成缺口。"
      ],
      "output": "<span class=\"c-mut\">目标：</span>\n<span class=\"c-blue\">让符合条件的用户领取优惠券</span>\n\n<span class=\"c-mut\">Agent 说明</span>\n<span class=\"c-green\">+</span> 新增优惠券领取接口\n\n<span class=\"c-mut\">Diff</span>\n<span class=\"c-blue\">3 个文件 · src/services/coupon.ts</span>\n\n<span class=\"c-mut\">代码版本</span>\n<span class=\"c-blue\">head a1b2c3d（随 Run 一起记录）</span>\n\n<span class=\"c-mut\">已声明缺口</span>\n<span class=\"c-amber\">?</span> 库存侧影响尚未检查"
    },
    "reuse": {
      "eyebrow": "影响与复用",
      "title": "把变更与已批准的检查匹配起来。",
      "description": "这次变更可能影响的已批准检查会被选中执行；没有已批准检查覆盖的地方，会明确写出缺口，而不是暗示已有保护。",
      "outputTitle": "影响 → 选定的检查",
      "foot": "示例数据 · 未验证范围明说，不藏起来",
      "points": [
        "已批准资产带版本，也带一次人的决定。",
        "只选这次变更可能影响的检查。",
        "缺失的检查是缺口，不是静默通过。"
      ],
      "output": "<span class=\"c-mut\">已选中</span>\n<span class=\"c-green\">+</span> inventory.stock-unchanged <span class=\"c-mut\">v2 · 已批准</span>\n<span class=\"c-green\">+</span> checkout.flow-baseline <span class=\"c-mut\">v1 · 已批准</span>\n\n<span class=\"c-mut\">候选</span>\n<span class=\"c-amber\">~</span> coupon.claim <span class=\"c-mut\">新增 · 待你决定</span>\n\n<span class=\"c-mut\">缺口</span>\n<span class=\"c-red\">!</span> 退款流程没有已批准检查\n\n<span class=\"c-mut\">不做宣称：</span>\n<span class=\"c-amber\">这个缺口不会被「附近的测试」覆盖</span>"
    },
    "evidence": {
      "eyebrow": "验证运行",
      "title": "一次运行，一个判定，证据附在后面。",
      "description": "选定的检查针对记录的版本执行。判定来自 Kernel 对已采集证据的判断——既不来自运行状态，也不经过模型。",
      "outputTitle": "运行 → 判定",
      "foot": "示例数据 · 跑完不等于通过",
      "points": [
        "每项检查记录它实际观测到什么。",
        "判定写明被违反的预期及其证据。",
        "被拒绝、执行不完整或无法验证，都不是 FAIL。"
      ],
      "output": "<span class=\"c-mut\">Run</span>\n<span class=\"c-blue\">RUN demo · 执行 2 项检查</span>\n\n<span class=\"c-mut\">检查结果</span>\n<span class=\"c-green\">通过</span> checkout.flow-baseline\n<span class=\"c-red\">失败</span> inventory.stock-unchanged\n\n<span class=\"c-mut\">判定：</span>\n<span class=\"c-red\">FAIL</span> 领取时库存 12 → 10\n\n<span class=\"c-mut\">证据</span>\n<span class=\"c-blue\">观测与断言均绑定 a1b2c3d</span>\n\n<span class=\"c-mut\">状态 ≠ 判定：</span>\n<span class=\"c-amber\">COMPLETED 表示跑完了，不是通过了</span>"
    }
  }
};

(function () {
  'use strict';

  var doc = document;

  /* ---------- 1. Sticky navigation ---------- */
  var nav = doc.getElementById('siteNav');
  function syncNav() {
    if (!nav) return;
    var y = window.pageYOffset || doc.documentElement.scrollTop || 0;
    nav.classList.toggle('scrolled', y > 8);
  }
  syncNav();
  window.addEventListener('scroll', syncNav, { passive: true });

  /* ---------- 2. Mobile menu ---------- */
  var menuBtn = doc.getElementById('menuToggle');
  var navLinks = doc.getElementById('navLinks');
  if (menuBtn && navLinks) {
    var setMenu = function (open) {
      navLinks.classList.toggle('open', open);
      menuBtn.setAttribute('aria-expanded', String(open));
      var label = open ? menuBtn.getAttribute('data-label-close') : menuBtn.getAttribute('data-label-open');
      if (label) menuBtn.setAttribute('aria-label', label);
      var use = menuBtn.querySelector('use');
      if (use) use.setAttribute('href', open ? '#mi-x' : '#mi-menu');
    };
    menuBtn.addEventListener('click', function () {
      setMenu(!navLinks.classList.contains('open'));
    });
    navLinks.addEventListener('click', function (e) {
      if (e.target.closest('a')) setMenu(false);
    });
    doc.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && navLinks.classList.contains('open')) {
        setMenu(false);
        menuBtn.focus();
      }
    });
    doc.addEventListener('click', function (e) {
      if (!navLinks.classList.contains('open')) return;
      if (nav && nav.contains(e.target)) return;
      setMenu(false);
    });
  }

  /* ---------- 3. Product demo tabs ---------- */
  var tabs = [].slice.call(doc.querySelectorAll('.mk-tab'));
  var panel = doc.getElementById('demoPanel');
  if (tabs.length && panel) {
    var el = {
      eyebrow: doc.getElementById('demoEyebrow'),
      title: doc.getElementById('demoTitle'),
      desc: doc.getElementById('demoDescription'),
      outTitle: doc.getElementById('outputTitle'),
      out: doc.getElementById('demoOutput'),
      foot: doc.getElementById('outputFoot'),
      points: doc.getElementById('demoPoints')
    };
    var lang = (doc.documentElement.lang || 'en').toLowerCase().indexOf('zh') === 0 ? 'zh' : 'en';
    var data = RG_DEMO[lang] || RG_DEMO.en;

    var render = function (key) {
      var d = data[key];
      if (!d) return;
      el.eyebrow.textContent = d.eyebrow;
      el.title.textContent = d.title;
      el.desc.textContent = d.description;
      el.outTitle.textContent = d.outputTitle;
      el.out.innerHTML = d.output;
      el.foot.textContent = d.foot;

      el.points.innerHTML = '';
      d.points.forEach(function (text) {
        var row = doc.createElement('div');
        row.className = 'mk-point';
        var icon = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
        icon.setAttribute('class', 'icon');
        icon.setAttribute('aria-hidden', 'true');
        var use = doc.createElementNS('http://www.w3.org/2000/svg', 'use');
        use.setAttribute('href', '#mi-check');
        icon.appendChild(use);
        var span = doc.createElement('span');
        span.textContent = text;
        row.appendChild(icon);
        row.appendChild(span);
        el.points.appendChild(row);
      });

      tabs.forEach(function (t) {
        var on = t.getAttribute('data-demo') === key;
        t.setAttribute('aria-selected', String(on));
        t.tabIndex = on ? 0 : -1;
      });
      panel.setAttribute('aria-labelledby', 'tab-' + key);
    };

    tabs.forEach(function (t) {
      t.addEventListener('click', function () {
        render(t.getAttribute('data-demo'));
      });
      t.addEventListener('keydown', function (e) {
        var i = tabs.indexOf(t);
        var next = null;
        if (e.key === 'ArrowRight') next = (i + 1) % tabs.length;
        if (e.key === 'ArrowLeft') next = (i - 1 + tabs.length) % tabs.length;
        if (e.key === 'Home') next = 0;
        if (e.key === 'End') next = tabs.length - 1;
        if (next === null) return;
        e.preventDefault();
        tabs[next].focus();
        render(tabs[next].getAttribute('data-demo'));
      });
    });

    render('understand');
  }

  /* ---------- 4. FAQ accordion ---------- */
  var faq = [].slice.call(doc.querySelectorAll('.mk-faq details'));
  faq.forEach(function (item) {
    item.addEventListener('toggle', function () {
      if (!item.open) return;
      faq.forEach(function (other) {
        if (other !== item) other.open = false;
      });
    });
  });

  /* ---------- 5. Active-section highlight ---------- */
  if ('IntersectionObserver' in window) {
    var anchors = [].slice.call(doc.querySelectorAll('#navLinks a'));
    var byId = {};
    anchors.forEach(function (a) {
      var id = (a.getAttribute('href') || '').split('#')[1];
      if (id) byId[id] = a;
    });
    var sections = Object.keys(byId).map(function (id) { return doc.getElementById(id); }).filter(Boolean);
    if (sections.length) {
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          anchors.forEach(function (a) { a.removeAttribute('aria-current'); });
          var a = byId[entry.target.id];
          if (a) a.setAttribute('aria-current', 'true');
        });
      }, { rootMargin: '-45% 0px -50% 0px', threshold: 0 });
      sections.forEach(function (s) { io.observe(s); });
    }
  }
  /* ---------- 5b. Sidebar table-of-contents highlight (long pages) ---------- */
  if ('IntersectionObserver' in window) {
    var sideAnchors = [].slice.call(doc.querySelectorAll('.mk-docside a[href^="#"]'));
    var sideById = {};
    sideAnchors.forEach(function (a) {
      var id = (a.getAttribute('href') || '').slice(1);
      if (id) sideById[id] = a;
    });
    var sideSections = Object.keys(sideById).map(function (id) { return doc.getElementById(id); }).filter(Boolean);
    if (sideSections.length) {
      var sideIo = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          sideAnchors.forEach(function (a) { a.removeAttribute('aria-current'); });
          var a = sideById[entry.target.id];
          if (a) a.setAttribute('aria-current', 'location');
        });
      }, { rootMargin: '-25% 0px -65% 0px', threshold: 0 });
      sideSections.forEach(function (s) { sideIo.observe(s); });
    }
  }

  /* ---------- 6. Copy buttons: code snippets and SHA-256 values ---------- */
  var copyBtns = [].slice.call(doc.querySelectorAll('.mk-copybtn'));
  copyBtns.forEach(function (btn) {
    btn.addEventListener('click', function () {
      var text = btn.getAttribute('data-copy');
      if (!text) {
        var wrap = btn.closest('.mk-snippet') || btn.parentElement;
        var pre = wrap ? wrap.querySelector('pre') : null;
        if (!pre) return;
        text = pre.textContent || '';
      }
      var label = btn.getAttribute('data-label-copied') || 'Copied';
      var done = function () {
        btn.textContent = label;
        btn.setAttribute('data-copied', 'true');
        setTimeout(function () {
          btn.textContent = original;
          btn.removeAttribute('data-copied');
        }, 1600);
      };
      var original = btn.textContent;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done, function () {
          /* Clipboard can be blocked on insecure origins; leave the button as is */
        });
      } else {
        var ta = doc.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        doc.body.appendChild(ta);
        ta.select();
        try { doc.execCommand('copy'); done(); } catch (e) { /* ignore */ }
        doc.body.removeChild(ta);
      }
    });
  });
})();

/* ==========================================================================
   8) Download centre: operating-system hint (never auto-downloads)

   The hint only highlights the matching platform card and names the detected
   system. When the browser cannot tell (or reports a phone/tablet), the page
   says so and the visitor picks a card manually; nothing is downloaded without
   an explicit click, and no architecture is guessed from the user agent.
   ========================================================================== */
(function () {
  var note = document.getElementById('dlDetect');
  if (!note) return;
  var cards = Array.prototype.slice.call(document.querySelectorAll('.mk-platcard[data-os]'));
  if (!cards.length) return;

  function detect() {
    var uaData = navigator.userAgentData;
    var platform = (uaData && uaData.platform) || navigator.platform || '';
    var ua = navigator.userAgent || '';
    var isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua)
      || ((uaData && uaData.mobile) === true);
    if (isMobile) return { os: null, mobile: true };
    var p = String(platform).toLowerCase();
    if (p.indexOf('win') === 0) return { os: 'windows', mobile: false };
    if (p.indexOf('mac') === 0) return { os: 'macos', mobile: false };
    if (p.indexOf('linux') === 0 || p.indexOf('x11') === 0) return { os: 'linux', mobile: false };
    if (/Windows/i.test(ua)) return { os: 'windows', mobile: false };
    if (/Mac OS X|Macintosh/i.test(ua)) return { os: 'macos', mobile: false };
    if (/Linux/i.test(ua)) return { os: 'linux', mobile: false };
    return { os: null, mobile: false };
  }

  function select(os, label) {
    cards.forEach(function (card) {
      card.classList.toggle('is-current', card.getAttribute('data-os') === os);
    });
    if (os && label) {
      note.textContent = note.getAttribute('data-matched') + ' ' + label;
      note.classList.add('is-matched');
      note.classList.remove('is-mobile');
    }
  }

  var result = detect();
  if (result.mobile) {
    note.textContent = note.getAttribute('data-mobile');
    note.classList.add('is-mobile');
  } else if (result.os) {
    var card = cards.filter(function (c) { return c.getAttribute('data-os') === result.os; })[0];
    var label = card ? (card.querySelector('h3') ? card.querySelector('h3').textContent : result.os) : result.os;
    select(result.os, label);
  } else {
    note.textContent = note.getAttribute('data-unknown');
  }

  /* Manual choice: clicking a platform heading also moves the highlight, so a
     wrong or missing detection never blocks anyone. */
  cards.forEach(function (card) {
    var head = card.querySelector('h3');
    if (!head) return;
    head.style.cursor = 'pointer';
    head.addEventListener('click', function () {
      select(card.getAttribute('data-os'), head.textContent);
    });
  });
})();

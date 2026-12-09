/* ==========================================================================
   Regression Guard - site interactions (no dependencies, no build, one file)

   1) Sticky nav darkens after 8px of scroll
   2) Mobile menu (aria-expanded / Esc / outside click / link click closes it)
   3) Product demo tabs (click + arrow keys + Home/End, roving tabindex)
   4) FAQ accordion (only one panel open at a time)
   5) Active-section nav highlight (IntersectionObserver, silently skipped
      when unsupported)

   Demo copy (RG_DEMO) lives here rather than in the templates: the markup in
   the templates is a static fallback for JS-disabled browsers, while the
   runtime source of truth is this file. Keeping both in one place avoids two
   half-updated copies.
   ========================================================================== */


var RG_DEMO = {
  "en": {
    "understand": {
      "eyebrow": "Bounded exploration",
      "title": "Explore only what you authorized.",
      "description": "In a host-agent session you pick a real app you can access and state a business goal. The agent observes within that boundary and keeps the raw evidence attached to what it saw.",
      "outputTitle": "SESSION SCOPE",
      "foot": "Illustrative data · the agent does not approve its own findings",
      "points": [
        "You provide the goal and the access authorization.",
        "The agent observes a real flow and records evidence.",
        "Findings are separated into facts, inference and unknowns."
      ],
      "output": "<span class=\"c-mut\">Goal:</span>\n<span class=\"c-blue\">Understand the inventory adjustment flow</span>\n\n<span class=\"c-mut\">Authorized surface</span>\n<span class=\"c-green\">+</span> One app you can access\n<span class=\"c-green\">+</span> Read and observe within scope\n\n<span class=\"c-mut\">Observed</span>\n<span class=\"c-blue\">before 10 · action 6 · after 4</span>\n\n<span class=\"c-mut\">Not observed</span>\n<span class=\"c-amber\">?</span> Other adjustment paths\n\n<span class=\"c-mut\">Status:</span>\n<span class=\"c-amber\">Candidate only, not an approved rule</span>"
    },
    "reuse": {
      "eyebrow": "Review package",
      "title": "See the evidence before the decision.",
      "description": "The result of exploration is a reviewable package, not a claim that tests were generated. It states the business object, behavior and before/action/after, with evidence and uncertainty made explicit.",
      "outputTitle": "REVIEW PACKAGE",
      "foot": "Illustrative data · a single observation is never frozen as a rule",
      "points": [
        "Name the business object and the behavior under review.",
        "Attach the observation to its original evidence.",
        "Mark what is fact, what is inference and what is unknown."
      ],
      "output": "<span class=\"c-mut\">Business object:</span>\n<span class=\"c-blue\">Inventory record</span>\n\n<span class=\"c-mut\">Behavior</span>\n<span class=\"c-green\">+</span> Adjust stock after a confirmed change\n\n<span class=\"c-mut\">Before / Action / After</span>\n<span class=\"c-blue\">10 / 6 / 4</span>\n\n<span class=\"c-mut\">Fact</span>\n<span class=\"c-green\">+</span> This observation happened\n\n<span class=\"c-mut\">Inference</span>\n<span class=\"c-amber\">~</span> after = before − adjustment\n\n<span class=\"c-mut\">Unknown</span>\n<span class=\"c-amber\">?</span> Is 6 the only valid value?"
    },
    "evidence": {
      "eyebrow": "Confirm and reuse",
      "title": "One human decision, then reuse.",
      "description": "You approve, edit, reject or ask for more evidence. Only then does a rule become a reusable check asset, whose next run produces PASS, FAIL or UNKNOWN from newly collected evidence.",
      "outputTitle": "APPROVAL → CHECK ASSET",
      "foot": "Illustrative data · no API key or model call is involved in a verdict",
      "points": [
        "You decide APPROVE / EDIT / REJECT / NEED MORE EVIDENCE.",
        "An approved rule is compiled into a versioned check asset.",
        "Later runs return UNKNOWN when evidence is insufficient."
      ],
      "output": "<span class=\"c-mut\">Your decision:</span>\n<span class=\"c-green\">APPROVE</span> with narrowed scope\n\n<span class=\"c-mut\">Check asset</span>\n<span class=\"c-blue\">inventory.adjust.scope</span>\n<span class=\"c-mut\">Version:</span> 2 · human-confirmed\n\n<span class=\"c-mut\">Next change</span>\n<span class=\"c-green\">PASS</span> target behavior held\n<span class=\"c-red\">FAIL</span> protection expectation violated\n<span class=\"c-amber\">UNKNOWN</span> evidence incomplete\n\n<span class=\"c-mut\">Never:</span>\n<span class=\"c-amber\">insufficient evidence → PASS</span>"
    }
  },
  "zh": {
    "understand": {
      "eyebrow": "有界探索",
      "title": "只探索你授权的范围。",
      "description": "在 Host Agent 会话里，你选一个有权访问的真实应用并说出业务目标。Agent 在该边界内观察，并把原始证据挂在它看到的内容上。",
      "outputTitle": "会话范围",
      "foot": "示例数据 · Agent 不批准自己提出的发现",
      "points": [
        "你提供目标与访问授权。",
        "Agent 观察真实流程并记录证据。",
        "发现被拆成事实、推断与未知。"
      ],
      "output": "<span class=\"c-mut\">目标：</span>\n<span class=\"c-blue\">理解库存调整流程</span>\n\n<span class=\"c-mut\">授权范围</span>\n<span class=\"c-green\">+</span> 一个你有权访问的应用\n<span class=\"c-green\">+</span> 在范围内只读与观察\n\n<span class=\"c-mut\">观测到</span>\n<span class=\"c-blue\">调整前 10 · 调整量 6 · 调整后 4</span>\n\n<span class=\"c-mut\">未观测</span>\n<span class=\"c-amber\">?</span> 是否还有其他调整路径\n\n<span class=\"c-mut\">状态：</span>\n<span class=\"c-amber\">仅为候选，不是已批准规则</span>"
    },
    "reuse": {
      "eyebrow": "审查包",
      "title": "先看证据，再做决定。",
      "description": "探索的结果是一份可审查的包，而不是一句「测试已生成」。它写清业务对象、行为与调整前 / 操作 / 调整后，并把证据和不确定性摆在明面上。",
      "outputTitle": "审查包",
      "foot": "示例数据 · 单次观测不会被写死成规则",
      "points": [
        "点明正在审查的业务对象与行为。",
        "把观测挂到原始证据上。",
        "标清哪些是事实、推断与未知。"
      ],
      "output": "<span class=\"c-mut\">业务对象：</span>\n<span class=\"c-blue\">库存记录</span>\n\n<span class=\"c-mut\">行为</span>\n<span class=\"c-green\">+</span> 确认变更后调整库存\n\n<span class=\"c-mut\">调整前 / 操作 / 调整后</span>\n<span class=\"c-blue\">10 / 6 / 4</span>\n\n<span class=\"c-mut\">事实</span>\n<span class=\"c-green\">+</span> 这次观测确实发生过\n\n<span class=\"c-mut\">推断</span>\n<span class=\"c-amber\">~</span> 调整后 = 调整前 − 调整量\n\n<span class=\"c-mut\">未知</span>\n<span class=\"c-amber\">?</span> 6 是唯一合法值吗？"
    },
    "evidence": {
      "eyebrow": "确认与复用",
      "title": "一次人的决定，之后持续复用。",
      "description": "由你批准、修改、否决或要求更多证据。只有之后，规则才成为可复用的检查资产；下一次运行用新采集的证据给出 PASS / FAIL / UNKNOWN。",
      "outputTitle": "批准 → 检查资产",
      "foot": "示例数据 · 判定不涉及模型调用，也无需 API Key",
      "points": [
        "由你决定批准 / 修改 / 否决 / 需要更多证据。",
        "获批规则被编译为带版本的检查资产。",
        "证据不足时后续运行返回 UNKNOWN。"
      ],
      "output": "<span class=\"c-mut\">你的决定：</span>\n<span class=\"c-green\">批准</span> 并缩小适用范围\n\n<span class=\"c-mut\">检查资产</span>\n<span class=\"c-blue\">inventory.adjust.scope</span>\n<span class=\"c-mut\">版本：</span> 2 · 人工确认\n\n<span class=\"c-mut\">下一次变更</span>\n<span class=\"c-green\">PASS</span> 目标行为仍然成立\n<span class=\"c-red\">FAIL</span> 保护预期被违反\n<span class=\"c-amber\">UNKNOWN</span> 证据不完整\n\n<span class=\"c-mut\">绝不：</span>\n<span class=\"c-amber\">证据不足 → PASS</span>"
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
})();

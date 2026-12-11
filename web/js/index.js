// Scripts for the landing page (index.html): legal popups, contact form and scroll reveal. Kept out
// of the HTML so the CSP can allow scripts from 'self'; the email-confirmed panel stays inline in
// index.html (allowed by hash in _headers) so the auth tokens are cleared even if this file fails.
(function(){
  function shut(m){ m.hidden = true; document.body.style.overflow = ""; }
  // The legal popups show /privacy and /terms - those pages hold the only copy of the text, so it
  // can't drift. Loaded on first open and restyled for the popup (h2 -> h4, .meta -> .lm-meta).
  // Nodes are cloned from the parsed page (no innerHTML). If loading fails, open the page itself.
  function fill(m){
    var src = m.getAttribute("data-src");
    if(!src || m.getAttribute("data-loaded")) return;
    var body = m.querySelector(".legal-body");
    fetch(src).then(function(r){ if(!r.ok) throw new Error(r.status); return r.text(); }).then(function(html){
      var page = new DOMParser().parseFromString(html, "text/html").querySelector("main .wrap");
      if(!page) throw new Error("no content");
      var title = body.querySelector("h3");
      body.textContent = "";
      body.appendChild(title);
      Array.prototype.forEach.call(page.children, function(el){
        if(el.matches(".eyebrow, h1")) return;
        var node;
        if(el.tagName === "H2"){ node = document.createElement("h4"); node.textContent = el.textContent; }
        else { node = document.importNode(el, true); if(el.classList.contains("meta")) node.className = "lm-meta"; }
        body.appendChild(node);
      });
      m.setAttribute("data-loaded", "1");
    }).catch(function(){ window.location.href = src; });
  }
  document.querySelectorAll("[data-modal]").forEach(function(t){
    t.addEventListener("click", function(e){
      // Cmd/Ctrl/Shift-click keeps the link's normal behaviour (the real /privacy or /terms page).
      if(e.metaKey || e.ctrlKey || e.shiftKey) return;
      e.preventDefault();
      var m = document.getElementById(t.getAttribute("data-modal") + "Modal");
      if(m){ m.hidden = false; document.body.style.overflow = "hidden"; fill(m); }
    });
  });
  document.querySelectorAll(".legal-modal [data-modal-close]").forEach(function(b){
    b.addEventListener("click", function(){ var m = b.closest(".modal"); if(m) shut(m); });
  });
  document.addEventListener("keydown", function(e){
    if(e.key === "Escape"){ document.querySelectorAll(".legal-modal:not([hidden])").forEach(shut); }
  });
})();

(function(){
  var cm = document.getElementById("contactModal");
  if(!cm) return;
  var form = document.getElementById("contactForm");
  var done = document.getElementById("contactDone");
  var err = document.getElementById("contactError");
  var btn = form.querySelector("button[type=submit]");
  // Bot check - the same widget as the app's sign-up. Drawn the first time the form
  // opens (it's hidden at page load) and reset after every send, since a token works only once.
  var TURNSTILE_SITEKEY = "0x4AAAAAAEPExtLuuQR3l2Fb";
  var captchaId = null;
  function renderCaptcha(tries){
    if(captchaId !== null) return;
    if(!window.turnstile){ if((tries || 0) < 40) setTimeout(function(){ renderCaptcha((tries || 0) + 1); }, 250); return; }
    captchaId = window.turnstile.render("#contactCaptcha", { sitekey: TURNSTILE_SITEKEY, theme: "auto", size: "flexible" });
  }
  function resetCaptcha(){ if(captchaId !== null && window.turnstile) window.turnstile.reset(captchaId); }
  function open(e){
    if(e) e.preventDefault();
    renderCaptcha();
    form.hidden = false; done.hidden = true; err.hidden = true;
    btn.disabled = false; btn.textContent = "Send message";
    cm.hidden = false; document.body.style.overflow = "hidden";
  }
  function close(){ cm.hidden = true; document.body.style.overflow = ""; }
  document.querySelectorAll("[data-contact]").forEach(function(a){ a.addEventListener("click", open); });
  cm.querySelectorAll("[data-contact-close]").forEach(function(b){ b.addEventListener("click", close); });
  document.addEventListener("keydown", function(e){ if(e.key === "Escape" && !cm.hidden) close(); });
  form.addEventListener("submit", function(e){
    e.preventDefault();
    var el = form.elements;
    var name = el.name.value.trim(), email = el.email.value.trim(), message = el.message.value.trim();
    err.hidden = true;
    if(!name || !email || !message){ err.textContent = "Please fill in all fields."; err.hidden = false; return; }
    var token = (captchaId !== null && window.turnstile) ? window.turnstile.getResponse(captchaId) : "";
    if(!token){ err.textContent = "Please complete the verification, then try again."; err.hidden = false; return; }
    btn.disabled = true; btn.textContent = "Sending…";
    fetch("https://api.upvital.app/contact", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: name, email: email, message: message, company: el.company.value, turnstileToken: token })
    })
    .then(function(r){ return r.json().catch(function(){ return {}; }).then(function(d){ return { ok: r.ok, d: d }; }); })
    .then(function(res){
      resetCaptcha();
      if(res.ok){ form.hidden = true; done.hidden = false; }
      else { err.textContent = (res.d && res.d.error) || "Something went wrong. Please try again."; err.hidden = false; btn.disabled = false; btn.textContent = "Send message"; }
    })
    .catch(function(){ resetCaptcha(); err.textContent = "Network error - please try again."; err.hidden = false; btn.disabled = false; btn.textContent = "Send message"; });
  });
})();

(function(){
  document.documentElement.classList.add("js");
  var rm = window.matchMedia && window.matchMedia("(prefers-reduced-motion:reduce)").matches;
  // Gauge fill on view
  var hero = document.getElementById("gaugeHero");
  // Reveal on scroll
  var items = document.querySelectorAll(".reveal");
  if(!("IntersectionObserver" in window) || rm){
    items.forEach(function(el){el.classList.add("in")});
    if(hero) hero.classList.add("on");
    return;
  }
  var io = new IntersectionObserver(function(entries){
    entries.forEach(function(e){
      if(e.isIntersecting){ e.target.classList.add("in"); io.unobserve(e.target); }
    });
  },{threshold:.14,rootMargin:"0px 0px -8% 0px"});
  items.forEach(function(el){io.observe(el)});
  // fire the hero gauge shortly after load
  setTimeout(function(){ if(hero) hero.classList.add("on"); }, 380);
})();

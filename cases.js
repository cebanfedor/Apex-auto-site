/* Кейсы: переключение фото по миниатюрам + просмотр на весь экран (для каждого кейса отдельно). */
(function(){
  "use strict";
  var HL = (document.documentElement.lang || "ru").slice(0, 2);
  var TT = {"Закрыть":{ro:"Închide", en:"Close"}, "Назад":{ro:"Înapoi", en:"Previous"}, "Вперёд":{ro:"Înainte", en:"Next"}};
  function t(s){ return (TT[s] && TT[s][HL]) || s; }
  var lb = null, lbImg, lbCount, startX = null, active = null;

  function build(){
    lb = document.createElement("div");
    lb.className = "caseLbV1"; lb.setAttribute("role", "dialog"); lb.setAttribute("aria-modal", "true");
    lb.innerHTML = '<img alt=""><button type="button" class="lbCloseV1" aria-label="' + t("Закрыть") + '">&times;</button><button type="button" class="lbPrevV1" aria-label="' + t("Назад") + '">&#8249;</button><button type="button" class="lbNextV1" aria-label="' + t("Вперёд") + '">&#8250;</button><span class="lbCountV1"></span>';
    document.body.appendChild(lb);
    lbImg = lb.querySelector("img"); lbCount = lb.querySelector(".lbCountV1");
    lb.querySelector(".lbCloseV1").addEventListener("click", close);
    lb.querySelector(".lbPrevV1").addEventListener("click", function(e){ e.stopPropagation(); if(active) active.show(active.cur - 1); });
    lb.querySelector(".lbNextV1").addEventListener("click", function(e){ e.stopPropagation(); if(active) active.show(active.cur + 1); });
    lb.addEventListener("click", function(e){ if(e.target === lb) close(); });
    lb.addEventListener("touchstart", function(e){ startX = e.touches[0].clientX; }, {passive:true});
    lb.addEventListener("touchend", function(e){
      if(startX == null || !active) return;
      var dx = e.changedTouches[0].clientX - startX; startX = null;
      if(Math.abs(dx) > 40) active.show(active.cur + (dx < 0 ? 1 : -1));
    });
  }
  function isOpen(){ return lb && lb.classList.contains("isOpenV1"); }
  function close(){ if(!lb) return; lb.classList.remove("isOpenV1"); document.documentElement.style.overflow = ""; }

  function init(card){
    var main = card.querySelector(".casePhotoMainV1"), cap = card.querySelector(".casePhotoCapV1");
    var stage = card.querySelector(".casePhotoStageV1"), zoom = card.querySelector(".caseZoomV1");
    var thumbs = Array.prototype.slice.call(card.querySelectorAll(".caseThumbsV1 button"));
    if(!main || !thumbs.length) return;
    var self = {cur: 0};
    self.show = function(i){
      self.cur = (i + thumbs.length) % thumbs.length;
      var b = thumbs[self.cur];
      main.src = b.dataset.src; main.__i18nAlt = undefined; main.alt = b.dataset.alt || "";
      if(cap) cap.textContent = b.dataset.cap || "";
      thumbs.forEach(function(x){ x.removeAttribute("aria-current"); });
      b.setAttribute("aria-current", "true");
      if(isOpen() && active === self){ lbImg.src = b.dataset.src; lbImg.__i18nAlt = undefined; lbImg.alt = b.dataset.alt || ""; lbCount.textContent = (self.cur + 1) + " / " + thumbs.length; }
    };
    function open(){
      if(!lb) build();
      active = self;
      lb.classList.add("isOpenV1"); document.documentElement.style.overflow = "hidden";
      self.show(self.cur);
      lb.querySelector(".lbCloseV1").focus();
    }
    // стрелки «назад / вперёд» прямо на фото
    function arrow(cls, label, ch, step){
      var a = document.createElement("button");
      a.type = "button"; a.className = "caseNavV1 " + cls; a.setAttribute("aria-label", label);
      a.innerHTML = "<span>" + ch + "</span>";
      a.addEventListener("click", function(e){ e.stopPropagation(); self.show(self.cur + step); });
      stage.appendChild(a);
    }
    if(thumbs.length > 1){ arrow("isPrevV1", t("Назад"), "&#8249;", -1); arrow("isNextV1", t("Вперёд"), "&#8250;", 1); }
    // свайп по фото на телефоне
    var sx = null, swiped = false;
    stage.addEventListener("touchstart", function(e){ sx = e.touches[0].clientX; swiped = false; }, {passive:true});
    stage.addEventListener("touchend", function(e){
      if(sx == null) return;
      var dx = e.changedTouches[0].clientX - sx; sx = null;
      if(Math.abs(dx) > 40){ swiped = true; self.show(self.cur + (dx < 0 ? 1 : -1)); }
    });
    thumbs.forEach(function(b, i){ b.addEventListener("click", function(){ self.show(i); }); });
    stage.addEventListener("click", function(){ if(swiped){ swiped = false; return; } open(); });
    if(zoom) zoom.addEventListener("click", function(e){ e.stopPropagation(); open(); });
  }
  document.querySelectorAll(".caseCardV1").forEach(init);
  document.addEventListener("keydown", function(e){
    if(!isOpen() || !active) return;
    if(e.key === "Escape") close();
    else if(e.key === "ArrowLeft") active.show(active.cur - 1);
    else if(e.key === "ArrowRight") active.show(active.cur + 1);
  });
})();

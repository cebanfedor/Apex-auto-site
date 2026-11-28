/* Кейсы: переключение фото по миниатюрам + просмотр фото на весь экран. */
(function(){
  "use strict";
  var main = document.getElementById("casePhotoMainV1"), cap = document.getElementById("casePhotoCapV1");
  var stage = document.querySelector(".casePhotoStageV1"), zoom = document.getElementById("caseZoomV1");
  var thumbs = Array.prototype.slice.call(document.querySelectorAll(".caseThumbsV1 button"));
  if(!main || !thumbs.length) return;
  var cur = 0, lb = null, lbImg, lbCount, startX = null;

  function show(i){
    cur = (i + thumbs.length) % thumbs.length;
    var b = thumbs[cur];
    main.src = b.dataset.src; main.alt = b.dataset.alt || "";
    if(cap) cap.textContent = b.dataset.cap || "";
    thumbs.forEach(function(x){ x.removeAttribute("aria-current"); });
    b.setAttribute("aria-current", "true");
    if(lb && lb.classList.contains("isOpenV1")){ lbImg.src = b.dataset.src; lbImg.alt = b.dataset.alt || ""; lbCount.textContent = (cur + 1) + " / " + thumbs.length; }
  }
  function build(){
    lb = document.createElement("div");
    lb.className = "caseLbV1"; lb.setAttribute("role", "dialog"); lb.setAttribute("aria-modal", "true");
    lb.innerHTML = '<img alt=""><button type="button" class="lbCloseV1" aria-label="Закрыть">&times;</button><button type="button" class="lbPrevV1" aria-label="Назад">&#8249;</button><button type="button" class="lbNextV1" aria-label="Вперёд">&#8250;</button><span class="lbCountV1"></span>';
    document.body.appendChild(lb);
    lbImg = lb.querySelector("img"); lbCount = lb.querySelector(".lbCountV1");
    lb.querySelector(".lbCloseV1").addEventListener("click", close);
    lb.querySelector(".lbPrevV1").addEventListener("click", function(e){ e.stopPropagation(); show(cur - 1); });
    lb.querySelector(".lbNextV1").addEventListener("click", function(e){ e.stopPropagation(); show(cur + 1); });
    lb.addEventListener("click", function(e){ if(e.target === lb) close(); });
    lb.addEventListener("touchstart", function(e){ startX = e.touches[0].clientX; }, {passive:true});
    lb.addEventListener("touchend", function(e){
      if(startX == null) return;
      var dx = e.changedTouches[0].clientX - startX; startX = null;
      if(Math.abs(dx) > 40) show(cur + (dx < 0 ? 1 : -1));
    });
  }
  function open(){
    if(!lb) build();
    lb.classList.add("isOpenV1"); document.documentElement.style.overflow = "hidden";
    show(cur);
    lb.querySelector(".lbCloseV1").focus();
  }
  function close(){
    if(!lb) return;
    lb.classList.remove("isOpenV1"); document.documentElement.style.overflow = "";
  }
  thumbs.forEach(function(b, i){ b.addEventListener("click", function(){ show(i); }); });
  stage.addEventListener("click", open);
  if(zoom) zoom.addEventListener("click", function(e){ e.stopPropagation(); open(); });
  document.addEventListener("keydown", function(e){
    if(!lb || !lb.classList.contains("isOpenV1")) return;
    if(e.key === "Escape") close();
    else if(e.key === "ArrowLeft") show(cur - 1);
    else if(e.key === "ArrowRight") show(cur + 1);
  });
})();

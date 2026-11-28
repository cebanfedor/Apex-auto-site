/* Кейсы: переключение главного фото по миниатюрам. */
(function(){
  "use strict";
  var main = document.getElementById("casePhotoMainV1"), cap = document.getElementById("casePhotoCapV1");
  if(!main) return;
  document.querySelectorAll(".caseThumbsV1 button").forEach(function(b){
    b.addEventListener("click", function(){
      main.src = b.dataset.src; main.alt = b.dataset.alt || "";
      if(cap){ cap.textContent = b.dataset.cap || ""; }
      document.querySelectorAll(".caseThumbsV1 button").forEach(function(x){ x.removeAttribute("aria-current"); });
      b.setAttribute("aria-current","true");
    });
  });
})();

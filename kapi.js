// Firebase modülü hiç yüklenemezse (ör. ağ gstatic'i engelliyorsa) kullanıcı boş ekranda beklemesin.
setTimeout(function () {
    if (window.gateReady) return;
    var m = document.getElementById('access-msg');
    if (m) m.textContent = 'Bağlantı kurulamadı. İnternet bağlantınızı kontrol edip sayfayı yenileyin.';
}, 12000);

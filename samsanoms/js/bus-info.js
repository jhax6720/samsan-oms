<!DOCTYPE html>
<html lang="ko">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>버스운행정보 - 삼산여객 운행관리 시스템</title>
  <link rel="stylesheet" href="css/style.css" />
</head>
<body>
  <header class="topbar">
    <a href="index.html?home=1" class="brand">
      <span class="brand-dot"></span>
      <span class="brand-title">버스운행정보</span>
    </a>
    <div class="nav-actions">
      <a href="index.html?home=1" class="nav-chip">처음으로</a>
      <a href="portal.html" class="nav-chip primary">종사자 포털</a>
    </div>
  </header>

  <main class="container fade-up">
    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:16px;">
      <h1 style="font-size:24px; font-weight:800; letter-spacing:-0.6px;">지금 운행 중인 버스예요</h1>
      <button type="button" class="btn btn-soft btn-sm" id="btn-refresh">새로고침</button>
    </div>

    <div class="seg-tabs">
      <button type="button" class="seg-btn active" data-tab="view-live">실시간 운행</button>
      <button type="button" class="seg-btn" data-tab="view-logs">변동 · 취소 내역</button>
    </div>

    <section id="view-live" class="tab-panel active">
      <div class="card">
        <div class="card-head">
          <div style="display:flex; align-items:center; gap:8px;">
            <span class="section-title">101번</span>
            <span class="badge badge-working" id="count-101">0대</span>
          </div>
          <span style="font-size:12.5px; color:var(--text-3);" id="last-updated">-</span>
        </div>
        <div id="list-101"></div>
      </div>

      <div class="card">
        <div class="card-head">
          <div style="display:flex; align-items:center; gap:8px;">
            <span class="section-title">202번</span>
            <span class="badge badge-working" id="count-202">0대</span>
          </div>
        </div>
        <div id="list-202"></div>
      </div>
    </section>

    <section id="view-logs" class="tab-panel">
      <div class="card">
        <div id="dispatch-log-list"></div>
      </div>
    </section>
  </main>

  <script type="module" src="js/bus-info.js"></script>
</body>
</html>

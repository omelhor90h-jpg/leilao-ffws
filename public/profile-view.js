(() => {
  const labels = {
    kills: "Abates", booyahs: "Booyahs", titles: "Títulos", picks: "Vezes escolhido",
    playerDrop: "Abates numa queda", teamDrop: "Abates do time numa queda",
    teamPointsDrop: "Mais pontos numa queda (time)",
    playerMatch: "Abates numa partida", teamMatch: "Abates do time numa partida",
    topBid: "Maior lance de arremate"
  };
  const records = {
    kills: "Mais abates na carreira", booyahs: "Mais booyahs na carreira",
    titles: "Mais títulos na carreira", picks: "Jogador mais escolhido",
    playerDrop: "Mais abates numa queda", teamDrop: "Mais abates do time numa queda",
    teamPointsDrop: "Mais pontos numa queda (time)",
    playerMatch: "Mais abates numa partida", teamMatch: "Mais abates do time numa partida",
    topBid: "Lance mais caro do leilão"
  };
  const icons = { playerDrop:"🎯", teamDrop:"💥", teamPointsDrop:"📈", playerMatch:"🎯", teamMatch:"💥", topBid:"💰",
    kills:"🎯", titles:"🏆", booyahs:"🍗", picks:"⭐" };
  const escape = v => String(v ?? "").replace(/[&<>"']/g, c => "&#" + c.charCodeAt(0) + ";");
  const metrics = ["kills", "booyahs", "titles"];
  const modeLabel = mode => mode === "br" ? "Mapa aberto" : mode === "4v4" ? "4v4" : "";

  window.ffwsProfileView = (person, {lang, translate, themes, portrait, badges = ""}) => {
    const p = person;
    const locale = lang === "pt" ? "pt-BR" : lang;
    const nf = new Intl.NumberFormat(locale);
    const t = label => escape(translate(label));
    const number = value => escape(nf.format(value || 0));
    const themeName = id => themes[id]?.name || id || "";
    const c = p.career || {};
    const header = '<header class="pm-hero"><div class="pm-portrait' + (p.badges?.supportPlan ? ' supporter-frame' : '') + '">' + (portrait || '<span aria-hidden="true">' + escape(p.name.slice(0, 2).toUpperCase()) + '</span>') +
      '</div><div><h2 id="pmName">' + escape(p.name) + badges + '</h2><p class="pm-sub">' +
      [p.club, p.role === "COACH" ? translate("Técnico") : p.role, themeName(p.theme), p.igl && "IGL"]
        .filter(Boolean).map(escape).join(" · ") + '</p></div>' +
      (p.r == null ? "" : '<div class="pm-ovr">' + number(p.r) + '<small>OVR</small></div>') + '</header>';
    const totals = [...metrics, ...(p.k === "p" ? ["picks"] : [])].map(id => {
      const pos = p.rankPos?.[id];
      return '<div class="pm-stat"><small>' + t(labels[id]) + '</small><b>' +
        number(id === "picks" ? p.picks : c[id]) + '</b>' +
        (pos ? '<span class="pm-rk' + (pos <= 3 ? " top" : "") + '" aria-label="' +
          t("Posição no ranking") + ' ' + number(pos) + '">#' + number(pos) + '</span>' : "") + '</div>';
    }).join("");
    function breakdown(title, rows) {
      if (!rows.length) return "";
      return '<section class="pm-sec"><h3>' + t(title) + '</h3><div class="pm-table"><table><thead><tr><th scope="col">' +
        t(title === "Por modo" ? "Modo" : "Campeonato") + '</th>' +
        metrics.map(id => '<th scope="col">' + t(labels[id]) + '</th>').join("") +
        '</tr></thead><tbody>' + rows.map(([label, row]) => '<tr><th scope="row">' + escape(label) + '</th>' +
          metrics.map(id => '<td>' + number(row[id]) + '</td>').join("") + '</tr>').join("") +
        '</tbody></table></div></section>';
    }
    function cards(title, items, names, empty) {
      return '<section class="pm-sec"><h3>' + t(title) + '</h3>' +
        (items.length ? '<div class="pm-cards">' + items.map(item => {
          const date = item.at ? new Date(item.at).toLocaleDateString(locale, {timeZone:"America/Sao_Paulo"}) : "";
          const details = [item.player, themeName(item.theme), modeLabel(item.mode), item.map, date]
            .filter(Boolean).map(escape).join(" · ");
          return '<article class="pm-mark"><i aria-hidden="true">' + (icons[item.id] || "★") +
            '</i><h4>' + t(names[item.id] || item.id) + '</h4><b>' +
            (item.id === "topBid" ? "R$ " : "") + number(item.v) + '</b>' +
            (details ? '<small>' + details + '</small>' : "") + '</article>';
        }).join("") + '</div>' : '<p class="pm-note">' + t(empty) + '</p>') + '</section>';
    }
    const playedModes = Object.entries(c.byMode || {}).map(([id, data]) => [translate(modeLabel(id) || id), data]);
    const championships = Object.entries(c.byTheme || {}).sort(([, a], [, b]) => (b.kills || 0) - (a.kills || 0))
      .map(([id, data]) => [themeName(id), data]);
    return header + '<div class="pm-content"><section class="pm-sec"><h3>' + t("Carreira") + '</h3><div class="pm-stats">' + totals +
      '</div></section>' + cards("Melhores marcas", p.best || [], labels, "Nenhuma marca pessoal registrada.") +
      cards("Recordes do site", p.records || [], records, "Nenhum recorde do site neste perfil.") +
      breakdown("Por modo", playedModes) + breakdown("Por campeonato", championships) + '</div>';
  };
})();

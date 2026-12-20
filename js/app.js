/* Interface de l'application de planning. */
{
  const { dates: D, regles: R, besoins: B, generateur: G, store: S } = window.PL;
  const $ = id => document.getElementById(id);
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const DANS_CADRE = (() => { try { return window.self !== window.top; } catch (e) { return true; } })();

  const TYPES_ABSENCE = [
    ['CP', 'Congé payé'], ['F', 'Formation'], ['RS', 'Repos supplémentaire dimanche'], ['MAL', 'Maladie'], ['ABS', 'Autre absence'],
    ['S0', 'Semaine à 0'], ['INDISPO', 'Indisponible (ne pas planifier)'],
    ['SOUHAIT_REPOS', 'Souhait : repos'], ['SOUHAIT_MATIN', 'Souhait : travailler le matin'], ['SOUHAIT_APREM', 'Souhait : travailler l\'après-midi']
  ];
  const LIB_ABSENCE = Object.fromEntries(TYPES_ABSENCE);
  const ABREV = { CP: 'CP', RS: 'RS', FER: 'Férié', MAL: 'Maladie', ABS: 'Absent', S0: 'Sem. à 0' };

  // ---------- État ----------
  let state = S.charger();
  let stockageOK = true;
  try { localStorage.setItem('__t', '1'); localStorage.removeItem('__t'); } catch (e) { stockageOK = false; }
  const hot = window.claude && window.claude.hot;
  const LUNDI_ACTUEL = D.monday(D.iso(new Date()));
  let lundi = LUNDI_ACTUEL;
  let jour = Math.min(5, D.weekday(D.iso(new Date())));
  let pinceau = null;
  let journal = [];
  let anneeCompteurs = Number(lundi.slice(0, 4));

  function demarrer(data) {
    if (data && data.state) state = S.normaliser(data.state);
    else if (state) state = S.normaliser(state);
    if (data && data.lundi) lundi = data.lundi;
    if (!state) { state = S.demo(lundi); toast('Données de démonstration chargées : remplacez-les par votre équipe et vos enjeux.'); }
    pinceau = pinceau || (B.activites(state)[0] || {}).code;
    if (hot && hot.snapshot) hot.snapshot(() => ({ state, lundi }));
    window.addEventListener('hashchange', rendre);
    rendre();
  }

  const sauver = () => S.sauver(state);
  const acts = () => B.activites(state);
  const act = code => B.activite(state, code);
  const collabsActifs = () => state.collaborateurs.filter(c => c.actif !== false);

  function toast(msg) {
    document.querySelectorAll('.toast').forEach(x => x.remove());
    const t = document.createElement('div');
    t.className = 'toast'; t.textContent = msg; t.setAttribute('role', 'status');
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 3500);
  }

  /** Couleur de texte lisible sur une couleur d'activité. */
  function encre(hex) {
    const h = String(hex || '#888').replace('#', '');
    const n = parseInt(h.length === 3 ? h.split('').map(x => x + x).join('') : h, 16);
    const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    return (0.299 * r + 0.587 * g + 0.114 * b) > 150 ? '#10131a' : '#ffffff';
  }
  const styleAct = code => { const a = act(code); return `background:${esc(a.couleur)};color:${encre(a.couleur)}`; };

  // ---------- Navigation ----------
  const VUES = { semaine: vueSemaine, journee: vueJournee, enjeux: vueEnjeux, equipe: vueEquipe, absences: vueAbsences, compteurs: vueCompteurs, parametres: vueParametres, regles: vueRegles };
  function vueCourante() { const h = location.hash.slice(1); return VUES[h] ? h : 'semaine'; }

  function rendre() {
    const v = vueCourante();
    document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('on', a.getAttribute('href') === '#' + v));
    $('sem-date').value = lundi;
    $('titre').firstChild.textContent = state.parametres.nom || 'Planning magasin';
    $('sous-titre').textContent = 'Semaine ' + D.isoWeek(lundi) + ' – du ' + D.fmtDate(lundi) + ' au ' + D.fmtDate(D.addDays(lundi, 6)) + '/' + D.addDays(lundi, 6).slice(0, 4);
    $('vue').innerHTML = VUES[v]();
  }

  $('sem-prec').onclick = () => { lundi = D.addDays(lundi, -7); rendre(); };
  $('sem-suiv').onclick = () => { lundi = D.addDays(lundi, 7); rendre(); };
  $('sem-date').onchange = e => { if (e.target.value) { lundi = D.monday(e.target.value); rendre(); } };

  // ---------- Horizon de planification (semaines d'avance) ----------
  function blocHorizon() {
    const avance = Number(state.parametres.avanceSemaines) || 5;
    const cible = D.addDays(LUNDI_ACTUEL, avance * 7);
    const hz = G.horizon(state, LUNDI_ACTUEL);
    const nb = hz ? Math.round((D.parse(hz) - D.parse(LUNDI_ACTUEL)) / (7 * 86400000)) : -1;
    const ok = nb >= avance;
    const texte = hz
      ? `Planning établi jusqu'à la semaine ${D.isoWeek(hz)} (du ${D.fmtDate(hz)} au ${D.fmtDate(D.addDays(hz, 6))}), soit ${Math.max(0, nb)} semaine${nb > 1 ? 's' : ''} d'avance.`
      : 'Aucun planning pour la semaine en cours.';
    return `<div class="horizon ${ok ? 'ok' : 'ko'}"><div><b>${ok ? 'Avance respectée' : 'Avance insuffisante'}</b> · ${texte} Objectif : ${avance} semaines d'avance, jusqu'à la semaine ${D.isoWeek(cible)}.</div>
      ${ok ? '' : `<button class="p" data-a="generer-avance">Générer les semaines manquantes</button>`}</div>`;
  }

  // ---------- Délégation d'événements ----------
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-a]');
    if (!el) return;
    const a = el.dataset.a;
    if (ACTIONS[a]) { e.preventDefault(); ACTIONS[a](el); }
  });
  document.addEventListener('keydown', e => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('td[data-a][tabindex]')) { e.preventDefault(); ACTIONS[e.target.dataset.a](e.target); }
  });
  document.addEventListener('change', e => {
    const el = e.target;
    if (el.dataset.besoin) {
      const [d, k] = el.dataset.besoin.split('|');
      state.besoins[d] = Object.assign({ ca: 0, commande: 0, passages: 0 }, state.besoins[d] || {});
      state.besoins[d][k] = Number(el.value) || 0;
      sauver(); rendre();
    } else if (el.dataset.collab) {
      const [id, k] = el.dataset.collab.split('|');
      const c = state.collaborateurs.find(x => x.id === id);
      if (!c) return;
      if (k === 'repos') {
        const j = Number(el.value);
        c.joursReposSouhaites = (c.joursReposSouhaites || []).filter(x => x !== j);
        if (el.checked) c.joursReposSouhaites.push(j);
      } else if (k === 'comp') {
        c.competences = (c.competences || []).filter(x => x !== el.value);
        if (el.checked) c.competences.push(el.value);
      } else if (el.type === 'checkbox') c[k] = el.checked;
      else if (k === 'contratH') c[k] = Number(el.value) || 0;
      else c[k] = el.value;
      if (k === 'activite' && !(c.competences || []).includes(c.activite)) c.competences = [c.activite].concat(c.competences || []);
      sauver();
      if (k === 'activite' || k === 'nom') rendre();
    } else if (el.dataset.act) {
      const [i, k] = el.dataset.act.split('|');
      const a = state.parametres.activites[Number(i)];
      const ancien = a.code;
      a[k] = el.type === 'number' ? Number(el.value) : el.value;
      if (k === 'code') {
        a.code = (el.value || ancien).trim().toUpperCase().slice(0, 6) || ancien;
        state.collaborateurs.forEach(c => { if (c.activite === ancien) c.activite = a.code; c.competences = (c.competences || []).map(x => x === ancien ? a.code : x); });
      }
      sauver(); rendre();
    } else if (el.dataset.param) {
      majParametre(el); sauver(); rendre();
    } else if (el.id === 'cpt-annee') {
      anneeCompteurs = Number(el.value); rendre();
    } else if (el.id === 'imp-fichier' || el.id === 'imp-json') {
      const f = el.files && el.files[0];
      if (!f) return;
      f.text().then(txt => {
        if (el.id === 'imp-json') importerJSON(txt);
        else { const n = el.dataset.cible === 'collab' ? S.importerCollaborateursCSV(state, txt) : S.importerBesoinsCSV(state, txt); sauver(); toast(n + ' ligne(s) importée(s).'); rendre(); }
      });
    }
  });

  function majParametre(el) {
    const parts = el.dataset.param.split('.');
    let o = state.parametres;
    for (let i = 0; i < parts.length - 1; i++) o = o[parts[i]];
    o[parts[parts.length - 1]] = el.type === 'checkbox' ? el.checked : el.type === 'number' ? Number(el.value) : el.value;
  }

  // ---------- Synthèses ----------
  function alertesParCase(alertes) {
    const parCase = {};
    alertes.forEach(a => { if (a.collabId) { const k = a.collabId + '|' + (a.jour == null ? 'x' : a.jour); parCase[k] = parCase[k] === 'erreur' ? 'erreur' : a.niveau; } });
    return parCase;
  }

  /** Écart cumulé à l'instant T : heures réalisées + absences - contrat x semaines saisies depuis janvier. */
  function ecartCumule(c) {
    const k = R.compteursAnnuels(state, c, Number(lundi.slice(0, 4)), lundi);
    return k.effectif + k.absences - c.contratH * 60 * k.semainesPlanifiees;
  }

  const signe = m => (m > 0 ? '+' : '') + D.fmtH(m);

  // ---------- Vue Semaine ----------
  function vueSemaine() {
    const dates = D.weekDates(lundi);
    const plan = state.plannings[lundi];
    const collabs = collabsActifs();
    const alertes = plan ? R.validerSemaine(state, lundi) : [];
    const parCase = alertesParCase(alertes);
    const besoins = dates.map(d => B.besoinJour(state, d));
    const nbErr = alertes.filter(a => a.niveau === 'erreur').length, nbAl = alertes.filter(a => a.niveau === 'alerte').length;

    let besoinVente = 0, planVente = 0, besoinTot = 0, planTot = 0, ca = 0;
    const venteCodes = new Set(acts().filter(a => a.source === 'ca').map(a => a.code));
    besoins.forEach((b, i) => { Object.entries(b.totalMinutes).forEach(([p, m]) => { besoinTot += m; if (venteCodes.has(p)) besoinVente += m; }); ca += Number((state.besoins[dates[i]] || {}).ca) || 0; });
    collabs.forEach(c => ((plan && plan[c.id]) || []).forEach(e => R.segmentsDe(e, c).forEach(sg => {
      const m = D.toMin(sg.fin) - D.toMin(sg.debut);
      if (act(sg.act).source !== 'aucune') planTot += m;
      if (venteCodes.has(sg.act)) planVente += m;
    })));
    const kpis = `<div class="kpis">
      <div class="kpi ${planVente < besoinVente * 0.95 ? 'bad' : 'good'}"><b>${D.fmtH(planVente)}</b><span>heures de vente planifiées / ${D.fmtH(besoinVente)} de besoin</span></div>
      <div class="kpi"><b>${planVente ? Math.round(ca / (planVente / 60)).toLocaleString('fr-FR') + ' €' : '–'}</b><span>CA prévu par heure de vente</span></div>
      <div class="kpi"><b>${D.fmtH(planTot)}</b><span>heures sur les activités à besoin / ${D.fmtH(besoinTot)}</span></div>
      <div class="kpi ${nbErr ? 'bad' : plan ? 'good' : ''}"><b>${plan ? nbErr + ' / ' + nbAl : '–'}</b><span>erreurs / alertes de règles sociales</span></div>
    </div>`;

    const bar = `<div class="bar">
      <button class="p" data-a="generer">${plan ? 'Regénérer cette semaine' : 'Générer cette semaine'}</button>
      <button data-a="generer-5">Générer les ${Number(state.parametres.avanceSemaines) || 5} semaines suivantes</button>
      <button data-a="copier-prec">Reconduire la semaine précédente</button>
      <button data-a="effacer" class="d">Effacer</button>
      <span class="sp"></span>
      <button data-a="export-csv">Exporter (CSV)</button>
      ${DANS_CADRE ? '' : '<button data-a="imprimer">Imprimer</button>'}
    </div>`;

    if (!collabs.length) return blocHorizon() + kpis + `<div class="empty">Ajoutez d'abord votre équipe dans l'onglet <a href="#equipe">Équipe</a>.</div>`;

    const entetes = dates.map((d, i) => {
      const b = besoins[i];
      const ferie = D.joursFeries(Number(d.slice(0, 4)))[d];
      const nbP = plan ? collabs.filter(c => R.estTravaille((plan[c.id] || [])[i])).length : 0;
      return `<th class="j ${b.ouvert ? '' : 'ferme'}"><a href="#journee" data-a="voir-jour" data-j="${i}">${D.JOURS[i]} ${D.fmtDate(d)}</a><small>${ferie ? esc(ferie) + ' · ' : ''}${b.ouvert ? nbP + ' présent' + (nbP > 1 ? 's' : '') : 'fermé'}</small></th>`;
    }).join('');

    const lignes = collabs.map(c => {
      const sem = (plan && plan[c.id]) || [null, null, null, null, null, null, null];
      const syn = R.syntheseSemaine(state, lundi, c);
      const ecart = syn.total - c.contratH * 60;
      const cum = ecartCumule(c);
      const cells = sem.map((e, i) => {
        const niv = parCase[c.id + '|' + i];
        const cls = niv === 'erreur' ? ' err' : niv === 'alerte' ? ' alt' : '';
        let html;
        if (R.estTravaille(e)) {
          html = `<div class="seg-liste${cls}">${R.segmentsDe(e, c).map(sg => `<div class="seg"><span class="h">${esc(sg.debut)}–${esc(sg.fin)}</span><span class="code" style="${styleAct(sg.act)}">${esc(sg.act)}</span></div>`).join('')}<div class="tj">${e.verrou ? '🔒 ' : ''}${D.fmtH(R.effectif(e))}</div></div>`;
        } else if (e) {
          html = `<div class="absent t-${esc(e.type)}${cls}">${esc(ABREV[e.type] || (R.TYPES[e.type] || {}).label || e.type)}${e.note ? '<small>' + esc(e.note) + '</small>' : ''}</div>`;
        } else html = `<div class="repos${cls}">R</div>`;
        return `<td class="c" tabindex="0" data-a="editer" data-c="${esc(c.id)}" data-j="${i}" aria-label="${esc(c.nom)}, ${D.JOURS[i]}">${html}</td>`;
      }).join('');
      return `<tr><th class="nom" scope="row"><b>${esc(c.nom)}</b><span class="code" style="${styleAct(R.activitePrincipale(c))}">${esc(R.activitePrincipale(c))}</span> <small>${c.contratH}h · ${esc(R.TYPES_CONTRAT[c.type] || c.type)}</small></th>
        <td class="n">${D.fmtH(syn.effectif)}${syn.absences ? '<small>+' + D.fmtH(syn.absences) + ' abs.</small>' : ''}</td>
        <td class="n ${parCase[c.id + '|x'] === 'erreur' ? 'neg' : ''}">${signe(ecart)}</td>
        <td class="n ${cum < 0 ? 'neg' : ''}">${signe(cum)}</td>${cells}</tr>`;
    }).join('');

    const table = `<div class="scroll"><table class="sem-table"><thead><tr><th>Collaborateur</th><th class="n">Planifié</th><th class="n">Écart contrat</th><th class="n">Écart cumulé</th>${entetes}</tr></thead><tbody>${lignes}</tbody></table></div>`;
    const info = plan ? '' : `<div class="note">Aucun planning pour cette semaine. Générez une proposition, ou cliquez sur une case pour saisir à la main.</div>`;
    const leg = `<p class="leg">${acts().map(a => `<span class="code" style="${styleAct(a.code)}">${esc(a.code)}</span> ${esc(a.libelle)}`).join(' &nbsp; ')} &nbsp;·&nbsp; R = repos · cliquez sur un jour pour la vue détaillée</p>`;
    return blocHorizon() + kpis + bar + info + leg + table + blocAlertes(alertes, collabs, null);
  }

  function blocAlertes(alertes, collabs, filtreJour) {
    const nom = id => (collabs.find(c => c.id === id) || {}).nom || '';
    const ordre = { erreur: 0, alerte: 1, info: 2 };
    let tous = alertes.concat(journal.filter(j => j.lundi === lundi));
    if (filtreJour != null) tous = tous.filter(a => a.jour == null || a.jour === filtreJour);
    tous.sort((a, b) => ordre[a.niveau] - ordre[b.niveau]);
    if (!state.plannings[lundi]) return '';
    if (!tous.length) return `<h2>Contrôle des règles</h2><div class="note">Aucun écart détecté.</div>`;
    return `<h2>Contrôle des règles</h2><ul class="alertes">${tous.map(a => `<li class="${a.niveau}"><b>${a.collabId ? esc(nom(a.collabId)) + ' · ' : ''}${a.jour != null ? D.JOURS[a.jour] + ' · ' : ''}${esc(a.regle || 'Génération')}</b> – ${esc(a.message)}</li>`).join('')}</ul>`;
  }

  // ---------- Vue Journée (Gantt) ----------
  function grilleVue() {
    const v0 = D.toMin(state.parametres.vueDebut || '06:00'), v1 = D.toMin(state.parametres.vueFin || '22:00');
    const slots = []; for (let m = v0; m < v1; m += 15) slots.push(m);
    return slots;
  }

  function occupation(e, c, slots) {
    const occ = slots.map(() => null);
    R.segmentsDe(e, c).forEach(sg => { const a0 = D.toMin(sg.debut), a1 = D.toMin(sg.fin); slots.forEach((m, k) => { if (m >= a0 && m < a1) occ[k] = sg.act; }); });
    return occ;
  }

  function vueJournee() {
    const dates = D.weekDates(lundi);
    const d = dates[jour];
    const b = B.besoinJour(state, d);
    const plan = state.plannings[lundi] || {};
    const collabs = collabsActifs();
    const slots = grilleVue();
    const N = slots.length;
    const cols = `grid-template-columns:minmax(130px,180px) repeat(${N},minmax(0,1fr)) repeat(4,54px)`;
    const heures = slots.map((m, k) => m % 60 === 0 ? `<div class="hh" style="grid-column:${k + 2}/span 4">${m / 60}h</div>` : '').join('');

    const cov = {};
    acts().forEach(a => { cov[a.code] = slots.map(() => 0); });
    collabs.forEach(c => R.segmentsDe((plan[c.id] || [])[jour], c).forEach(sg => {
      if (!cov[sg.act]) cov[sg.act] = slots.map(() => 0);
      B.ajouterSegment(cov[sg.act], slots, sg);
    }));
    const besoinSlot = code => slots.map(m => { const k = b.creneaux.indexOf(m); return k >= 0 && b.postes[code] ? b.postes[code][k] : 0; });

    const lignesAct = acts().map(a => {
      const bs = besoinSlot(a.code), cv = cov[a.code] || slots.map(() => 0);
      const aBesoin = a.source !== 'aucune';
      if (!aBesoin && !cv.some(x => x > 0)) return '';
      const cells = slots.map((m, k) => {
        const p = Math.round(cv[k] * 10) / 10, n = bs[k];
        let cls = '';
        if (aBesoin && n > 0) cls = p + 0.25 < n ? (p + 1 <= n ? 'k2' : 'k1') : (p > n + 1.25 ? 'k3' : 'k0');
        const txt = p > 0 ? (Number.isInteger(p) ? p : p.toFixed(1)) : '';
        return `<div class="cc ${cls}${m % 60 === 0 ? ' hr' : ''}" title="${D.toHHMM(m)} · ${esc(a.code)} : ${p} présent(s)${aBesoin ? ' pour un besoin de ' + n.toFixed(1) : ''}">${txt}</div>`;
      }).join('');
      const pl = Math.round(cv.reduce((x, y) => x + y, 0) * 15), bt = b.totalMinutes[a.code] || 0;
      return `<div class="lab act" style="${styleAct(a.code)}">${esc(a.libelle)}</div>${cells}<div class="st ${aBesoin && pl < bt * 0.95 ? 'neg' : ''}" style="grid-column:span 4">${D.fmtH(pl)}${aBesoin ? ' / ' + D.fmtH(bt) : ''}</div>`;
    }).join('');

    const ouvreA = b.ouvert ? b.debutJournee : null, fermeA = b.ouvert ? b.finJournee : null;
    const lignesCollab = collabs.map(c => {
      const sem = plan[c.id] || [null, null, null, null, null, null, null];
      const e = sem[jour];
      const syn = R.syntheseSemaine(state, lundi, c);
      const reste = c.contratH * 60 - syn.total;
      let cells;
      if (e && !R.estTravaille(e)) {
        cells = `<div class="abs-row t-${esc(e.type)}" style="grid-column:span ${N}" data-c="${esc(c.id)}" data-k="0">${esc((R.TYPES[e.type] || {}).label || e.type)}${e.note ? ' · ' + esc(e.note) : ''}</div>`;
      } else {
        const occ = occupation(e, c, slots);
        cells = slots.map((m, k) => {
          const a = occ[k];
          const debutSeg = a && (k === 0 || occ[k - 1] !== a);
          const hors = ouvreA == null || m < ouvreA || m >= fermeA;
          return `<div class="gc${a ? ' on' : ''}${debutSeg ? ' deb' : ''}${hors ? ' hors' : ''}${m % 60 === 0 ? ' hr' : ''}" data-c="${esc(c.id)}" data-k="${k}"${a ? ` style="${styleAct(a)}"` : ''}>${debutSeg ? esc(a) : ''}</div>`;
        }).join('');
      }
      const etat = !e ? '<small class="mute">repos</small>' : '';
      return `<div class="lab"><a href="#" data-a="editer" data-c="${esc(c.id)}" data-j="${jour}">${esc(c.nom)}</a><small>${esc((c.competences || [R.activitePrincipale(c)]).join(' · '))}</small>${etat}</div>${cells}
        <div class="st">${R.estTravaille(e) ? D.fmtH(R.effectif(e)) : ''}</div><div class="st">${D.fmtH(syn.total)}</div><div class="st">${c.contratH}h</div><div class="st ${reste < 0 ? 'neg' : ''}">${signe(reste)}</div>`;
    }).join('');

    const jours = dates.map((x, k) => `<button data-a="jour" data-j="${k}" ${k === jour ? 'class="p"' : ''}>${D.JOURS_COURTS[k]} ${D.fmtDate(x)}</button>`).join('');
    const palette = acts().map(a => `<button class="pin ${pinceau === a.code ? 'sel' : ''}" data-a="pinceau" data-code="${esc(a.code)}" style="${styleAct(a.code)}" title="${esc(a.libelle)}">${esc(a.code)}</button>`).join('') +
      `<button class="pin gomme ${pinceau === '' ? 'sel' : ''}" data-a="pinceau" data-code="">Gomme</button>`;
    const enj = state.besoins[d] || {};
    const alertes = state.plannings[lundi] ? R.validerSemaine(state, lundi) : [];
    const nbPresents = collabs.filter(c => R.estTravaille((plan[c.id] || [])[jour])).length;
    const nbAbs = collabs.length - nbPresents;

    return blocHorizon() + `<div class="row jours noprint">${jours}</div>
      <h2>${D.fmtDateLong(d)} <small class="mute">· ${nbPresents} présent${nbPresents > 1 ? 's' : ''}, ${nbAbs} absent${nbAbs > 1 ? 's' : ''} ou en repos${b.ouvert ? ` · ouvert ${D.toHHMM(b.debut)}–${D.toHHMM(b.fin)} · CA ${Number(enj.ca || 0).toLocaleString('fr-FR')} € · commandé ${Number(enj.commande || 0).toLocaleString('fr-FR')} € · ${Number(enj.passages || 0).toLocaleString('fr-FR')} passages` : ' · fermé'}</small></h2>
      <div class="bar noprint pinceaux"><span class="mute">Pinceau</span>${palette}<span class="mute aide">Cliquez-glissez sur la ligne d'un collaborateur pour lui affecter l'activité choisie. Cliquez sur son nom pour saisir les horaires.</span></div>
      <div class="scroll"><div class="gantt" style="${cols}">
        <div class="lab tete">Besoin par activité</div>${heures}<div class="st tete" style="grid-column:span 4">Planifié / besoin</div>
        ${lignesAct}
        <div class="lab tete sep">Collaborateurs</div><div class="sep" style="grid-column:span ${N}"></div><div class="st tete sep">Jour</div><div class="st tete sep">Sem.</div><div class="st tete sep">Contrat</div><div class="st tete sep">Reste</div>
        ${lignesCollab}
      </div></div>
      <p class="leg">Chiffres : personnes présentes par quart d'heure · <span class="cc k0 ex">2</span> besoin couvert <span class="cc k1 ex">1</span> léger manque <span class="cc k2 ex">1</span> sous-effectif <span class="cc k3 ex">4</span> sur-effectif · zone grisée : magasin fermé</p>
      ${blocAlertes(alertes, collabs, jour)}`;
  }

  // Peinture au pinceau dans la vue Journée
  let peinture = null;
  document.addEventListener('pointerdown', e => {
    const cell = e.target.closest('.gantt .gc, .gantt .abs-row');
    if (!cell || e.button > 0) return;
    e.preventDefault();
    if (cell.classList.contains('abs-row')) { ouvrirEdition(cell.dataset.c, jour); return; }
    peinture = { c: cell.dataset.c, k0: Number(cell.dataset.k), k1: Number(cell.dataset.k) };
    apercuPeinture();
  });
  document.addEventListener('pointermove', e => {
    if (!peinture) return;
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const cell = el && el.closest('.gantt .gc');
    if (cell && cell.dataset.c === peinture.c && Number(cell.dataset.k) !== peinture.k1) { peinture.k1 = Number(cell.dataset.k); apercuPeinture(); }
  });
  document.addEventListener('pointerup', () => { if (peinture) finirPeinture(); });
  document.addEventListener('pointercancel', () => { if (peinture) finirPeinture(); });

  function apercuPeinture() {
    const a = Math.min(peinture.k0, peinture.k1), z = Math.max(peinture.k0, peinture.k1);
    document.querySelectorAll(`.gantt .gc[data-c="${CSS.escape(peinture.c)}"]`).forEach(x => {
      const k = Number(x.dataset.k);
      const dedans = k >= a && k <= z;
      x.classList.toggle('peint', dedans);
      if (dedans) x.style.cssText = pinceau ? styleAct(pinceau) : 'background:transparent;color:inherit';
    });
  }

  function finirPeinture() {
    const p = peinture; peinture = null;
    const slots = grilleVue();
    const c = state.collaborateurs.find(x => x.id === p.c);
    const planSem = state.plannings[lundi] = state.plannings[lundi] || {};
    const sem = planSem[p.c] = planSem[p.c] || [null, null, null, null, null, null, null];
    const e = sem[jour];
    const occ = R.estTravaille(e) ? occupation(e, c, slots) : slots.map(() => null);
    const a = Math.min(p.k0, p.k1), z = Math.max(p.k0, p.k1);
    for (let k = a; k <= z; k++) occ[k] = pinceau || null;
    const segments = [];
    occ.forEach((x, k) => {
      if (!x) return;
      const der = segments[segments.length - 1];
      if (der && der.act === x && der.fin === D.toHHMM(slots[k])) der.fin = D.toHHMM(slots[k] + 15);
      else segments.push({ debut: D.toHHMM(slots[k]), fin: D.toHHMM(slots[k] + 15), act: x });
    });
    if (!segments.length) sem[jour] = null;
    else sem[jour] = R.completer(Object.assign({}, R.estTravaille(e) ? e : {}, { type: 'T', segments }));
    sauver(); rendre();
  }

  // ---------- Édition d'une journée (dialogue) ----------
  let ligneSeg = null;
  function ouvrirEdition(collabId, j) {
    const c = state.collaborateurs.find(x => x.id === collabId);
    const plan = state.plannings[lundi] = state.plannings[lundi] || {};
    const sem = plan[collabId] = plan[collabId] || [null, null, null, null, null, null, null];
    const e = sem[j];
    const b = B.besoinJour(state, D.addDays(lundi, j));
    let segs = R.segmentsDe(e, c).map(x => Object.assign({}, x));
    if (!segs.length) {
      const deb = b.ouvert ? b.debut : 9 * 60;
      segs = [{ debut: D.toHHMM(deb), fin: '12:30', act: R.activitePrincipale(c) }, { debut: '13:30', fin: D.toHHMM(Math.min(deb + 9 * 60, b.ouvert ? b.fin : 18 * 60)), act: R.activitePrincipale(c) }];
    }
    const type = !e ? 'R' : R.estTravaille(e) ? 'T' : e.type;
    const types = [['T', 'Travail'], ['R', 'Repos']].concat(Object.entries(R.TYPES).filter(([, v]) => v.absence).map(([k, v]) => [k, v.label]));
    ligneSeg = (sg) => `<div class="segrow"><input type="time" step="900" class="sg-d" value="${esc(sg.debut)}" aria-label="Début"><input type="time" step="900" class="sg-f" value="${esc(sg.fin)}" aria-label="Fin"><select class="sg-a" aria-label="Activité">${acts().map(a => `<option value="${esc(a.code)}" ${sg.act === a.code ? 'selected' : ''}>${esc(a.code)} – ${esc(a.libelle)}</option>`).join('')}</select><button type="button" class="d" data-a="seg-suppr" aria-label="Retirer la séquence">✕</button></div>`;
    $('dlg-form').innerHTML = `
      <h3>${esc(c.nom)} · ${D.fmtDateLong(D.addDays(lundi, j))}</h3>
      <label>Type de journée<select id="ed-type">${types.map(([k, l]) => `<option value="${k}" ${type === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
      <div id="ed-segs" ${type === 'T' ? '' : 'hidden'}>
        <p class="mute" style="margin-top:12px">Séquences de la journée (une par activité). Un trou entre deux séquences correspond à la coupure.</p>
        <div id="seg-liste">${segs.map(ligneSeg).join('')}</div>
        <button type="button" data-a="seg-ajout">Ajouter une séquence</button>
        <label class="chk"><input id="ed-demande" type="checkbox" ${e && e.demandeCollab ? 'checked' : ''}> À la demande / avec l'accord du collaborateur (coupure jusqu'à 2h, séquence courte)</label>
        <label class="chk"><input id="ed-derog" type="checkbox" ${e && e.derogatoire ? 'checked' : ''}> Horaire dérogatoire (inventaire, réimplantation : 2 jours max par an)</label>
      </div>
      <label class="chk"><input id="ed-verrou" type="checkbox" ${e && e.verrou ? 'checked' : ''}> Verrouiller (conservé lors d'une nouvelle génération)</label>
      <label>Note<input id="ed-note" value="${esc((e && e.note) || '')}"></label>
      <p class="mute" id="ed-calc"></p>
      <div class="act"><button type="button" data-a="ed-annuler">Annuler</button><button type="button" class="p" data-a="ed-ok">Enregistrer</button></div>`;
    $('dlg').dataset.c = collabId; $('dlg').dataset.j = j;
    $('dlg-form').oninput = calculerEdition; $('dlg-form').onchange = calculerEdition; calculerEdition();
    $('dlg').showModal();
  }

  function calculerEdition() {
    $('ed-segs').hidden = $('ed-type').value !== 'T';
    const tmp = R.completer({ type: 'T', segments: lireSegments() });
    $('ed-calc').textContent = $('ed-type').value === 'T' && tmp.segments.length ? `Temps effectif ${D.fmtH(R.effectif(tmp))} · amplitude ${D.fmtH(R.amplitude(tmp))}${tmp.pauseDebut ? ' · coupure ' + tmp.pauseDebut + '–' + tmp.pauseFin : ''} · pause rémunérée conseillée ${R.pauseRemuneree(tmp)} min` : '';
  }

  function lireSegments() {
    return [...document.querySelectorAll('#seg-liste .segrow')].map(r => ({ debut: r.querySelector('.sg-d').value, fin: r.querySelector('.sg-f').value, act: r.querySelector('.sg-a').value }))
      .filter(x => x.debut && x.fin && x.fin > x.debut);
  }

  function enregistrerEdition() {
    const id = $('dlg').dataset.c, j = Number($('dlg').dataset.j);
    const sem = state.plannings[lundi][id];
    const t = $('ed-type').value;
    let e = null;
    if (t === 'T') {
      const segs = lireSegments();
      if (segs.length) e = R.completer({ type: 'T', segments: segs });
      if (e && $('ed-demande').checked) e.demandeCollab = true;
      if (e && $('ed-derog').checked) e.derogatoire = true;
    } else if (t !== 'R') e = { type: t };
    if (e && $('ed-verrou').checked) e.verrou = true;
    if (e && $('ed-note').value) e.note = $('ed-note').value;
    sem[j] = e;
    sauver(); $('dlg').close(); rendre();
  }

  // ---------- Actions ----------
  const ACTIONS = {
    generer() {
      const res = G.generer(state, lundi);
      state.plannings[lundi] = res.plan;
      journal = journal.filter(j => j.lundi !== lundi).concat(res.journal.map(j => Object.assign({ lundi }, j)));
      sauver(); rendre(); toast('Semaine générée (cases verrouillées conservées).');
    },
    'generer-5'() {
      const n = Number(state.parametres.avanceSemaines) || 5;
      const r = G.genererPlusieurs(state, D.addDays(lundi, 7), n);
      journal = journal.concat(r.journal);
      sauver(); rendre();
      toast(r.faits.length ? `${r.faits.length} semaine(s) générée(s) : S${r.faits.map(D.isoWeek).join(', S')}. Les semaines déjà planifiées sont conservées.` : 'Les semaines suivantes sont déjà planifiées.');
    },
    'generer-avance'() {
      const n = (Number(state.parametres.avanceSemaines) || 5) + 1;
      const r = G.genererPlusieurs(state, LUNDI_ACTUEL, n);
      journal = journal.concat(r.journal);
      sauver(); rendre();
      toast(`${r.faits.length} semaine(s) générée(s). Vérifiez les alertes de chaque semaine.`);
    },
    'copier-prec'() {
      const prec = state.plannings[D.addDays(lundi, -7)];
      if (!prec) { toast('Pas de planning la semaine précédente.'); return; }
      state.plannings[lundi] = JSON.parse(JSON.stringify(prec));
      sauver(); rendre(); toast('Semaine précédente reconduite : vérifiez les absences et les alertes.');
    },
    effacer() { confirmer('Effacer le planning de la semaine ' + D.isoWeek(lundi) + ' ?', () => { delete state.plannings[lundi]; sauver(); rendre(); }); },
    'export-csv'() { exporter('planning-semaine-' + lundi + '.csv', S.exporterPlanningCSV(state, lundi), 'text/csv'); },
    imprimer() { window.print(); },
    editer(el) { ouvrirEdition(el.dataset.c, Number(el.dataset.j)); },
    'voir-jour'(el) { jour = Number(el.dataset.j); if (location.hash === '#journee') rendre(); else location.hash = '#journee'; },
    jour(el) { jour = Number(el.dataset.j); rendre(); },
    pinceau(el) { pinceau = el.dataset.code; document.querySelectorAll('.pin').forEach(x => x.classList.toggle('sel', x === el)); },
    'seg-ajout'() {
      const segs = lireSegments(); const der = segs[segs.length - 1];
      const deb = der ? der.fin : '09:00';
      const fin = D.toHHMM(Math.min(D.toMin(deb) + 120, 23 * 60 + 45));
      $('seg-liste').insertAdjacentHTML('beforeend', ligneSeg({ debut: deb, fin, act: der ? der.act : (acts()[0] || {}).code }));
      calculerEdition();
    },
    'seg-suppr'(el) { el.closest('.segrow').remove(); calculerEdition(); },
    'ed-ok'() { enregistrerEdition(); },
    'ed-annuler'() { $('dlg').close(); },
    'besoins-copier'() {
      D.weekDates(lundi).forEach(d => { const src = state.besoins[D.addDays(d, -7)]; if (src) state.besoins[d] = Object.assign({}, src); });
      sauver(); rendre(); toast('Enjeux recopiés depuis la semaine précédente.');
    },
    'besoins-n1'() {
      D.weekDates(lundi).forEach(d => { const src = state.besoins[D.addDays(d, -364)]; if (src) state.besoins[d] = Object.assign({}, src); });
      sauver(); rendre(); toast('Enjeux repris de la même semaine l\'an dernier (si saisis).');
    },
    'import-coller'(el) {
      const txt = $('imp-texte').value;
      const n = el.dataset.cible === 'collab' ? S.importerCollaborateursCSV(state, txt) : S.importerBesoinsCSV(state, txt);
      sauver(); toast(n + ' ligne(s) importée(s).'); rendre();
    },
    'collab-ajout'() {
      const a = (acts()[0] || {}).code || 'VEN';
      state.collaborateurs.push({ id: S.uid(), nom: 'Nouveau collaborateur', activite: a, competences: [a], contratH: 35, type: 'module', volontaireDimanche: false, souhaitDimanche: 'journee', joursReposSouhaites: [], actif: true });
      sauver(); rendre();
    },
    'collab-suppr'(el) {
      const c = state.collaborateurs.find(x => x.id === el.dataset.c);
      confirmer('Supprimer ' + c.nom + ' et ses absences ?', () => {
        state.collaborateurs = state.collaborateurs.filter(x => x.id !== c.id);
        state.absences = state.absences.filter(a => a.collabId !== c.id);
        sauver(); rendre();
      });
    },
    'abs-ajout'() {
      const a = { id: S.uid(), collabId: $('ab-c').value, type: $('ab-t').value, debut: $('ab-d').value, fin: $('ab-f').value || $('ab-d').value, heureDebut: $('ab-hd').value, heureFin: $('ab-hf').value, accordCollab: $('ab-acc').checked, note: $('ab-n').value };
      if (!a.collabId || !a.debut) { toast('Choisissez un collaborateur et une date.'); return; }
      if (a.fin < a.debut) { toast('La date de fin est avant la date de début.'); return; }
      state.absences.push(a); sauver(); rendre();
      toast('Ajouté. Regénérez les semaines concernées pour en tenir compte.');
    },
    'abs-suppr'(el) { state.absences = state.absences.filter(a => a.id !== el.dataset.id); sauver(); rendre(); },
    'act-ajout'() {
      const n = state.parametres.activites.length + 1;
      state.parametres.activites.push({ code: 'A' + n, libelle: 'Nouvelle activité', couleur: '#64748b', source: 'aucune', part: 100, effectifMin: 0, heuresFixes: 0, debut: '', fin: '' });
      sauver(); rendre();
    },
    'act-suppr'(el) {
      const a = state.parametres.activites[Number(el.dataset.i)];
      confirmer(`Supprimer l'activité ${a.code} ? Les séquences déjà planifiées garderont ce code.`, () => { state.parametres.activites.splice(Number(el.dataset.i), 1); sauver(); rendre(); });
    },
    'json-export'() { exporter('planning-magasin-sauvegarde.json', JSON.stringify(state, null, 1), 'application/json'); },
    demo() { confirmer('Remplacer toutes les données par le jeu de démonstration ?', () => { state = S.demo(lundi); sauver(); rendre(); }); },
    vider() { confirmer('Effacer toutes les données (équipe, enjeux, plannings) ?', () => { state = S.etatVide(); sauver(); rendre(); }); },
    'copier-texte'() {
      const t = $('exp-texte');
      if (navigator.clipboard) navigator.clipboard.writeText(t.value).then(() => toast('Copié.'), () => { t.select(); toast('Sélectionné : faites Ctrl+C.'); });
      else t.select();
    },
    telecharger(el) {
      try {
        const blob = new Blob(['\ufeff' + $('exp-texte').value], { type: el.dataset.mime });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob); a.download = el.dataset.nom;
        document.body.appendChild(a); a.click(); a.remove();
      } catch (e) { toast('Téléchargement impossible ici : utilisez Copier.'); }
    },
    'dlg-fermer'() { $('dlg').close(); },
    'conf-ok'() { $('dlg').close(); const f = confirmerCb; confirmerCb = null; if (f) f(); }
  };

  let confirmerCb = null;
  function confirmer(msg, cb) {
    confirmerCb = cb;
    $('dlg-form').innerHTML = `<h3>${esc(msg)}</h3><div class="act"><button type="button" data-a="dlg-fermer">Annuler</button><button type="button" class="p" data-a="conf-ok">Confirmer</button></div>`;
    $('dlg').showModal();
  }

  function exporter(nom, texte, mime) {
    $('dlg-form').innerHTML = `<h3>Exporter ${esc(nom)}</h3>
      <textarea id="exp-texte" readonly>${esc(texte)}</textarea>
      <div class="act"><button type="button" data-a="dlg-fermer">Fermer</button><button type="button" data-a="copier-texte">Copier</button><button type="button" class="p" data-a="telecharger" data-nom="${esc(nom)}" data-mime="${esc(mime)}">Télécharger</button></div>`;
    $('dlg').showModal();
  }

  function importerJSON(txt) {
    try {
      const s = JSON.parse(txt);
      if (!s || !Array.isArray(s.collaborateurs)) throw new Error('format');
      state = S.normaliser(s); sauver(); rendre(); toast('Sauvegarde restaurée.');
    } catch (e) { toast('Fichier de sauvegarde illisible.'); }
  }

  // ---------- Vue Enjeux ----------
  function vueEnjeux() {
    const dates = D.weekDates(lundi);
    const r = state.parametres.ratios;
    const ab = B.activitesAvecBesoin(state);
    const tot = { ca: 0, commande: 0, passages: 0 }, totH = {};
    const lignes = dates.map((d, i) => {
      const b = state.besoins[d] || {};
      const h = B.horairesJour(state, d);
      const bj = B.besoinJour(state, d);
      ['ca', 'commande', 'passages'].forEach(k => { tot[k] += Number(b[k]) || 0; });
      ab.forEach(a => { totH[a.code] = (totH[a.code] || 0) + (bj.totalMinutes[a.code] || 0); });
      const inp = k => `<input type="number" min="0" step="1" inputmode="numeric" data-besoin="${d}|${k}" value="${esc(b[k] != null ? b[k] : '')}" aria-label="${k} ${D.JOURS[i]}">`;
      return `<tr><td>${D.JOURS[i]} ${D.fmtDate(d)}${h.ouvert ? '' : ' <small class="mute">(fermé)</small>'}</td><td>${inp('ca')}</td><td>${inp('commande')}</td><td>${inp('passages')}</td>${ab.map(a => `<td class="n">${D.fmtH(bj.totalMinutes[a.code] || 0)}</td>`).join('')}</tr>`;
    }).join('');
    const fmt = n => Math.round(n).toLocaleString('fr-FR');
    return `<h2>Enjeux de la semaine</h2>
      <p class="mute">Heures nécessaires calculées avec vos ratios (${fmt(r.caParHeureVente)} € de CA et ${fmt(r.commandeParHeure)} € commandés par heure de vente, ${fmt(r.passagesParHeureCaisse)} passages par heure de caisse) et la source de chaque activité, puis réparties par quart d'heure selon le profil de fréquentation. Réglages dans <a href="#parametres">Paramètres</a>.</p>
      <div class="bar"><button data-a="besoins-copier">Recopier la semaine précédente</button><button data-a="besoins-n1">Reprendre la même semaine N-1</button></div>
      <div class="scroll"><table><thead><tr><th>Jour</th><th>CA prévu (€)</th><th>Montant commandé (€)</th><th>Passages caisse</th>${ab.map(a => `<th class="n"><span class="code" style="${styleAct(a.code)}">${esc(a.code)}</span></th>`).join('')}</tr></thead>
      <tbody>${lignes}<tr><th>Total</th><th class="n">${fmt(tot.ca)} €</th><th class="n">${fmt(tot.commande)} €</th><th class="n">${fmt(tot.passages)}</th>${ab.map(a => `<th class="n">${D.fmtH(totH[a.code] || 0)}</th>`).join('')}</tr></tbody></table></div>
      ${blocImport('besoins', 'date;ca;montant_commande;passages_caisse\n04/01/2027;11500;3500;320\n05/01/2027;11800;3600;330')}`;
  }

  function blocImport(cible, exemple) {
    const c = cible === 'collab' ? 'collab' : 'besoins';
    return `<h3>Importer un fichier (CSV, séparateur ; ou ,)</h3>
      <p class="mute">Colonnes attendues, dans n'importe quel ordre (export Excel « CSV » accepté) :</p>
      <pre class="note">${esc(exemple)}</pre>
      <div class="row"><label style="flex:1 1 260px">Fichier<input id="imp-fichier" data-cible="${c}" type="file" accept=".csv,.txt"></label></div>
      <label>…ou collez le contenu ici<textarea id="imp-texte" placeholder="${esc(exemple.split('\n')[0])}"></textarea></label>
      <div class="bar"><button data-a="import-coller" data-cible="${c}">Importer le texte collé</button></div>`;
  }

  // ---------- Vue Équipe ----------
  function vueEquipe() {
    const lignes = state.collaborateurs.map(c => {
      const f = k => `data-collab="${esc(c.id)}|${k}"`;
      const comp = c.competences || [];
      return `<tr>
        <td><input ${f('nom')} value="${esc(c.nom)}" aria-label="Nom"></td>
        <td><select ${f('activite')} aria-label="Activité principale">${acts().map(a => `<option value="${esc(a.code)}" ${R.activitePrincipale(c) === a.code ? 'selected' : ''}>${esc(a.code)} – ${esc(a.libelle)}</option>`).join('')}</select></td>
        <td><div class="row" style="gap:2px 8px">${acts().map(a => `<label class="chk" style="margin:0"><input type="checkbox" ${f('comp')} value="${esc(a.code)}" ${comp.includes(a.code) ? 'checked' : ''}>${esc(a.code)}</label>`).join('')}</div></td>
        <td><input ${f('contratH')} type="number" min="0" max="48" step="0.5" value="${c.contratH}" aria-label="Heures contrat" style="width:76px"></td>
        <td><select ${f('type')} aria-label="Type de contrat">${Object.entries(R.TYPES_CONTRAT).map(([k, v]) => `<option value="${k}" ${c.type === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></td>
        <td><label class="chk"><input type="checkbox" ${f('volontaireDimanche')} ${c.volontaireDimanche ? 'checked' : ''}> volontaire</label>
            <select ${f('souhaitDimanche')} aria-label="Souhait dimanche"><option value="journee" ${c.souhaitDimanche !== 'demi' ? 'selected' : ''}>journée</option><option value="demi" ${c.souhaitDimanche === 'demi' ? 'selected' : ''}>demi-journée</option></select></td>
        <td><label class="chk"><input type="checkbox" ${f('volontaireFerie')} ${c.volontaireFerie ? 'checked' : ''}> volontaire</label></td>
        <td><div class="row" style="gap:2px 8px">${D.JOURS_COURTS.slice(0, 6).map((j, i) => `<label class="chk" style="margin:0"><input type="checkbox" ${f('repos')} value="${i}" ${(c.joursReposSouhaites || []).includes(i) ? 'checked' : ''}>${j}</label>`).join('')}</div></td>
        <td><input ${f('heureDebutMin')} type="time" value="${esc(c.heureDebutMin || '')}" aria-label="Pas avant"><input ${f('heureFinMax')} type="time" value="${esc(c.heureFinMax || '')}" aria-label="Pas après" style="margin-top:4px"></td>
        <td><label class="chk"><input type="checkbox" ${f('actif')} ${c.actif !== false ? 'checked' : ''}> actif</label><button class="d" data-a="collab-suppr" data-c="${esc(c.id)}">Supprimer</button></td></tr>`;
    }).join('');
    return `<h2>Équipe</h2>
      <p class="mute">L'activité principale est privilégiée ; les compétences cochées permettent au générateur d'affecter le collaborateur à d'autres activités dans la journée quand le besoin y est plus fort. Le travail du dimanche et des jours fériés est réservé aux volontaires.</p>
      <div class="bar"><button class="p" data-a="collab-ajout">Ajouter un collaborateur</button></div>
      ${state.collaborateurs.length ? `<div class="scroll"><table style="min-width:1300px"><thead><tr><th>Nom</th><th>Activité principale</th><th>Compétences</th><th>Contrat (h)</th><th>Type</th><th>Dimanche</th><th>Fériés</th><th>Repos souhaités</th><th>Pas avant / après</th><th></th></tr></thead><tbody>${lignes}</tbody></table></div>` : '<div class="empty">Aucun collaborateur.</div>'}
      ${blocImport('collab', 'nom;activite;competences;contrat_h;type;volontaire_dimanche\nMartin Alice;VEN;CAI;35;module;oui\nPetit Bruno;CAI;VEN/MER;27;annualise;non')}`;
  }

  // ---------- Vue Absences ----------
  function vueAbsences() {
    const collabs = state.collaborateurs;
    const nom = id => (collabs.find(c => c.id === id) || {}).nom || '?';
    const liste = state.absences.slice().sort((a, b) => a.debut.localeCompare(b.debut));
    return `<h2>Absences, formations et souhaits</h2>
      <p class="mute">Congés, formations et indisponibilités sont respectés à la génération. Les souhaits (repos, matin, après-midi) sont pris en compte autant que le besoin le permet.</p>
      <div class="grid">
        <label>Collaborateur<select id="ab-c">${collabs.map(c => `<option value="${esc(c.id)}">${esc(c.nom)}</option>`).join('')}</select></label>
        <label>Type<select id="ab-t">${TYPES_ABSENCE.map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select></label>
        <label>Du<input id="ab-d" type="date" value="${lundi}"></label>
        <label>Au<input id="ab-f" type="date" value="${lundi}"></label>
        <label>Heure début (formation)<input id="ab-hd" type="time"></label>
        <label>Heure fin (formation)<input id="ab-hf" type="time"></label>
        <label>Note<input id="ab-n"></label>
        <label class="chk" style="align-self:end"><input id="ab-acc" type="checkbox"> Accord du collaborateur</label>
      </div>
      <div class="bar" style="margin-top:12px"><button class="p" data-a="abs-ajout">Ajouter</button></div>
      ${liste.length ? `<div class="scroll"><table><thead><tr><th>Collaborateur</th><th>Type</th><th>Du</th><th>Au</th><th>Note</th><th></th></tr></thead><tbody>${liste.map(a => `<tr><td>${esc(nom(a.collabId))}</td><td>${esc(LIB_ABSENCE[a.type] || a.type)}${a.type === 'F' && a.heureDebut ? ' ' + esc(a.heureDebut) + '–' + esc(a.heureFin) : ''}</td><td>${D.fmtDate(a.debut)}</td><td>${D.fmtDate(a.fin || a.debut)}</td><td>${esc(a.note || '')}${a.accordCollab ? ' <span class="tag">accord</span>' : ''}</td><td><button class="d" data-a="abs-suppr" data-id="${esc(a.id)}">Retirer</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">Rien de saisi.</div>'}`;
  }

  // ---------- Vue Compteurs ----------
  function vueCompteurs() {
    const an = anneeCompteurs;
    const lignes = collabsActifs().map(c => {
      const k = R.compteursAnnuels(state, c, an);
      const fs = c.type === 'fin_semaine';
      const wk = k.weekendsParTrimestre.map((n, t) => `<span class="${!fs && n < 2 && k.semainesParTrimestre[t] >= 12 ? 'pill' : 'pill i'}" title="${k.semainesParTrimestre[t]} semaine(s) saisie(s)">${n}</span>`).join(' ');
      return `<tr><td><b>${esc(c.nom)}</b><br><small>${c.contratH}h · ${esc(R.TYPES_CONTRAT[c.type])}</small></td>
        <td class="n">${D.fmtH(k.effectif)}<br><small>+ ${D.fmtH(k.absences)} abs.</small></td>
        <td class="n">${D.fmtH(k.objectifAnnuel)}<br><small>${k.semainesPlanifiees} sem. saisies</small></td>
        <td class="n">${k.dimanchesTravailles}<br><small>${D.fmtH(k.heuresDimanche)} majorées 150 %</small></td>
        <td class="n">${fs ? '–' : k.dimanchesNonTravailles}</td>
        <td class="n">${fs ? '–' : k.reposSupAcquis.toLocaleString('fr-FR') + ' j'}</td>
        <td>${wk}<br><small>${k.weekendsNonTravailles} sur l'année (min. 12)</small></td>
        <td class="n">${k.semaines44} / 8</td>
        <td class="n">${k.semaines6j} / 6</td>
        <td class="n">${k.feriesTravailles}</td>
        <td class="n">${k.derogatoires} / 2</td></tr>`;
    }).join('');
    return `<h2>Compteurs annuels</h2>
      <div class="bar"><label style="width:140px">Année<select id="cpt-annee">${[an - 1, an, an + 1].map(y => `<option ${y === an ? 'selected' : ''}>${y}</option>`).join('')}</select></label></div>
      <p class="mute">Calculés sur les semaines saisies dans l'outil. Repos supplémentaires : 0,5 j de 1 à 15 dimanches, 1 j de 16 à 25, 1,5 j au-delà, à prendre avant le 31 décembre de l'année suivante. Week-ends non travaillés : 2 à 4 par trimestre (CP compris).</p>
      <div class="scroll"><table style="min-width:1050px"><thead><tr><th>Collaborateur</th><th class="n">Heures effectives</th><th class="n">Objectif annuel (1607h prorata)</th><th class="n">Dimanches travaillés</th><th class="n">Dimanches libres</th><th class="n">Repos sup. acquis</th><th>Week-ends libres T1 T2 T3 T4</th><th class="n">Semaines > 42h</th><th class="n">Semaines 6 jours</th><th class="n">Fériés travaillés</th><th class="n">Jours dérogatoires</th></tr></thead><tbody>${lignes}</tbody></table></div>`;
  }

  // ---------- Vue Paramètres ----------
  function vueParametres() {
    const p = state.parametres;
    const n = (k, v, extra) => `<input type="number" data-param="${k}" value="${esc(v)}" ${extra || 'min="0"'}>`;
    const horaires = p.horaires.map((h, i) => `<tr><td>${D.JOURS[i]}</td><td><input type="checkbox" data-param="horaires.${i}.ouvert" ${h.ouvert ? 'checked' : ''} aria-label="Ouvert ${D.JOURS[i]}"></td><td><input type="time" data-param="horaires.${i}.debut" value="${esc(h.debut)}" aria-label="Ouverture"></td><td><input type="time" data-param="horaires.${i}.fin" value="${esc(h.fin)}" aria-label="Fermeture"></td></tr>`).join('');
    const heures = []; for (let h = 6; h <= 22; h++) heures.push(h);
    const profil = (nom, lib) => `<tr><th>${lib}</th>${heures.map(h => `<td><input type="number" min="0" data-param="profils.${nom}.${h}" value="${p.profils[nom][h] || 0}" style="width:52px;padding:4px" aria-label="${lib} ${h}h"></td>`).join('')}</tr>`;
    const lignesAct = p.activites.map((a, i) => {
      const f = k => `data-act="${i}|${k}"`;
      return `<tr>
        <td><input ${f('code')} value="${esc(a.code)}" style="width:80px;text-transform:uppercase" aria-label="Code"></td>
        <td><input ${f('libelle')} value="${esc(a.libelle)}" aria-label="Libellé"></td>
        <td><input ${f('couleur')} type="color" value="${esc(a.couleur)}" aria-label="Couleur" style="width:52px;padding:2px;height:38px"></td>
        <td><select ${f('source')} aria-label="Source du besoin">${Object.entries(B.SOURCES).map(([k, l]) => `<option value="${k}" ${a.source === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></td>
        <td><input ${f('part')} type="number" min="0" max="100" value="${a.part == null ? 100 : a.part}" style="width:70px" aria-label="Part" ${a.source === 'ca' || a.source === 'passages' ? '' : 'disabled'}></td>
        <td><input ${f('heuresFixes')} type="number" min="0" step="0.5" value="${a.heuresFixes || 0}" style="width:70px" aria-label="Heures fixes" ${a.source === 'fixe' ? '' : 'disabled'}></td>
        <td><input ${f('debut')} type="time" value="${esc(a.debut || '')}" aria-label="Fenêtre début" ${a.source === 'fixe' ? '' : 'disabled'}><input ${f('fin')} type="time" value="${esc(a.fin || '')}" aria-label="Fenêtre fin" style="margin-top:4px" ${a.source === 'fixe' ? '' : 'disabled'}></td>
        <td><input ${f('effectifMin')} type="number" min="0" value="${a.effectifMin || 0}" style="width:64px" aria-label="Effectif minimum" ${a.source === 'aucune' ? 'disabled' : ''}></td>
        <td><button class="d" data-a="act-suppr" data-i="${i}">Supprimer</button></td></tr>`;
    }).join('');
    return `<h2>Activités</h2>
      <p class="mute">Ajoutez autant d'activités que nécessaire (vente découpe, drive, facing, relevé de rupture…). La « part » répartit une même source entre plusieurs activités, par exemple 75 % VEN et 25 % VDE pour le CA.</p>
      <div class="scroll"><table style="min-width:1000px"><thead><tr><th>Code</th><th>Libellé</th><th>Couleur</th><th>Source du besoin</th><th>Part %</th><th>Heures / jour</th><th>Fenêtre</th><th>Effectif min.</th><th></th></tr></thead><tbody>${lignesAct}</tbody></table></div>
      <div class="bar" style="margin-top:10px"><button data-a="act-ajout">Ajouter une activité</button></div>
      <h2>Magasin</h2>
      <div class="grid"><label>Nom du magasin<input data-param="nom" value="${esc(p.nom)}"></label>
      <label>Semaines d'avance à tenir${n('avanceSemaines', p.avanceSemaines || 5, 'min="1" max="12"')}</label>
      <label>Coupure repas planifiée (min)${n('pauseRepas', p.pauseRepas, 'min="30" max="60" step="15"')}</label>
      <label>Vue journée : de<input type="time" data-param="vueDebut" value="${esc(p.vueDebut || '06:00')}"></label>
      <label>Vue journée : à<input type="time" data-param="vueFin" value="${esc(p.vueFin || '22:00')}"></label>
      <label class="chk" style="align-self:end"><input type="checkbox" data-param="ouvertureFeries" ${p.ouvertureFeries ? 'checked' : ''}> Ouvert les jours fériés</label></div>
      <h3>Horaires d'ouverture</h3>
      <div class="scroll"><table style="max-width:560px"><thead><tr><th>Jour</th><th>Ouvert</th><th>Ouverture</th><th>Fermeture</th></tr></thead><tbody>${horaires}</tbody></table></div>
      <h2>Productivité</h2>
      <div class="grid">
        <label>CA par heure de vente (€)${n('ratios.caParHeureVente', p.ratios.caParHeureVente)}</label>
        <label>Montant commandé par heure de vente (€)${n('ratios.commandeParHeure', p.ratios.commandeParHeure)}</label>
        <label>Passages par heure de caisse${n('ratios.passagesParHeureCaisse', p.ratios.passagesParHeureCaisse)}</label>
      </div>
      <h3>Profil de fréquentation (poids par heure)</h3>
      <p class="mute">Répartit les heures nécessaires sur la journée. Seules les proportions comptent.</p>
      <div class="scroll"><table><thead><tr><th></th>${heures.map(h => `<th>${h}h</th>`).join('')}</tr></thead><tbody>${profil('semaine', 'Lun–Ven')}${profil('samedi', 'Samedi')}${profil('dimanche', 'Dimanche')}</tbody></table></div>
      <h2>Sauvegarde</h2>
      <p class="mute">${stockageOK ? 'Les données sont enregistrées dans ce navigateur, sur cet appareil.' : 'Ce navigateur n\'autorise pas l\'enregistrement local : exportez une sauvegarde avant de fermer la page.'} Exportez régulièrement une sauvegarde pour la conserver ou la transmettre.</p>
      <div class="bar"><button class="p" data-a="json-export">Exporter une sauvegarde</button><label style="width:280px">Restaurer une sauvegarde<input id="imp-json" type="file" accept=".json"></label></div>
      <div class="bar"><button data-a="demo">Charger les données de démonstration</button><button class="d" data-a="vider">Tout effacer</button></div>`;
  }

  // ---------- Vue Règles ----------
  function vueRegles() {
    const bloc = (t, items) => `<h3>${t}</h3><ul>${items.map(i => `<li>${i}</li>`).join('')}</ul>`;
    return `<div class="regles"><h2>Règles appliquées par l'outil</h2>
      <p class="mute">Issues de l'accord temps de travail magasin (suivi en heures, au 1er janvier 2024) et des règles du travail du dimanche. Erreur = règle non respectée ; alerte = point à vérifier ou exception possible.</p>
      ${bloc('Planification', [`Tenir ${Number(state.parametres.avanceSemaines) || 5} semaines d'avance : l'outil affiche l'horizon planifié et génère les semaines manquantes.`, 'Une journée peut enchaîner plusieurs activités ; un trou entre deux séquences est la coupure.'])}
      ${bloc('Durée du travail', ['1607 h par an pour un temps plein présent toute l\'année (hors CP), au prorata du contrat.', 'Amplitude maximale de 12h, coupure comprise ; 8h pour la MER et les HSC qui débutent avant 7h00.', 'Journée de 3h minimum, 5h pour un annualisé (sauf demande ou accord du collaborateur, ou dimanche).', 'Si la coupure fait 1h ou moins, une des deux séquences peut faire 2h minimum.', 'Horaires dérogatoires (inventaires, réimplantations), 2 jours par an : 12h de travail, 13h d\'amplitude, 9h de repos quotidien, 2 interruptions.'])}
      ${bloc('Semaine', ['5 jours travaillés ; 6 jours possible 6 semaines par an, jamais deux semaines de suite.', 'Jamais plus de 6 jours consécutifs (contrôlé avec la semaine précédente).', 'Semaine basse : moins de 35h. Semaine haute : 35h à 42h ; jusqu\'à 44h 8 fois par an, 2 semaines consécutives maximum, 48h absolu.', 'Présence minimale : 29h sur 5 jours, 24h sur 4, 18h sur 3, 12h sur 2, 5h sur 1.', 'Temps partiel annualisé : ± 10 % de l\'horaire contrat chaque semaine ; 1 à 2 semaines à 0 possibles par an, et après le 31 octobre seulement avec l\'accord du collaborateur.'])}
      ${bloc('Repos et pauses', ['2 jours de repos hebdomadaires, dont au moins une journée entière.', '11h de repos consécutives entre deux journées.', 'Une seule coupure dépointée, de 30 min à 1h (jusqu\'à 2h sur demande du collaborateur), départ entre 11h et 14h.', 'Pause rémunérée : environ 10 min pour une séquence de moins de 6h, 20 min consécutives à partir de 6h.'])}
      ${bloc('Dimanche, jours fériés et week-ends', ['Dimanche et jours fériés uniquement sur volontariat (sauf contrats fin de semaine).', 'Roulement équitable entre volontaires : le générateur choisit d\'abord ceux qui ont le moins de dimanches travaillés.', 'Dimanche travaillé : les 2 jours de repos sont pris du lundi au samedi de la même semaine.', '12 dimanches non travaillés par an (CP compris), dont au moins 1 par mois.', '12 week-ends non travaillés par an, 2 à 4 par trimestre (CP compris).', 'Majoration : 150 % le dimanche, 200 % un dimanche férié (non cumulables).', 'Repos supplémentaires : 0,5 j (1 à 15 dimanches), 1 j (16 à 25), 1,5 j (plus de 25), à prendre avant le 31 décembre de l\'année suivante.'])}
      ${bloc('Autres', ['Travail de nuit (21h–6h) exceptionnel et majoré : signalé en information.', 'Flexibilité rentrée des classes (3h le matin ou le soir) : à saisir comme souhait au moins 5 semaines à l\'avance.'])}
      <h3>Hypothèses de l'outil</h3><ul><li>Les semaines non saisies dans l'outil comptent comme des week-ends et dimanches non travaillés.</li><li>Un jour de congé compte pour 1/5 de l'horaire contrat dans le total de la semaine.</li><li>Les seuils sont regroupés dans <code>js/rules.js</code> (objet <code>REGLES</code>).</li></ul></div>`;
  }

  if (hot && hot.ready) hot.ready(d => demarrer(d || {})); else demarrer((hot && hot.data) || {});
}

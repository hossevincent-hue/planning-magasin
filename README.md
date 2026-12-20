# Planning magasin

Outil web pour construire les plannings hebdomadaires du magasin **au plus juste des besoins de vente**, en respectant l'accord temps de travail (suivi en heures, 1er janvier 2024) et les règles du travail du dimanche.

## Ce que fait l'outil

1. **Enjeux du jour** : vous saisissez (ou importez en CSV) le CA prévu, le montant commandé et les passages caisse de chaque jour.
2. **Activités paramétrables** : Vente, Caisse, Logistique, Mise en rayon, Formation, Mission… et toutes celles que vous ajoutez (vente découpe, drive, facing, relevé de rupture). Chaque activité tire son besoin du CA, des passages caisse, d'heures fixes par jour, ou d'aucune source ; une même source peut être partagée entre plusieurs activités.
3. **Besoin par quart d'heure** : les heures nécessaires sont réparties selon un profil de fréquentation, avec un effectif minimum par activité.
4. **Contraintes** : congés, formations, indisponibilités, semaines à 0, souhaits de repos / matin / après-midi, volontariat dimanche et jours fériés, compétences de chacun.
5. **5 semaines d'avance** : l'outil affiche jusqu'où le planning est établi et génère les semaines manquantes en un clic (le nombre de semaines est réglable).
6. **Génération** : les horaires sont placés là où le besoin restant est le plus fort, et chaque journée est découpée en activités selon les compétences (plusieurs activités dans la même journée).
7. **Vue Semaine** : séquences et activités de chaque collaborateur, absences et repos bien visibles, écart au contrat et écart cumulé.
8. **Vue Journée** : diagramme de Gantt au quart d'heure avec, en haut, les présents par activité comparés au besoin, et en dessous les collaborateurs présents et absents. Un pinceau permet d'affecter une activité par cliquer-glisser.
9. **Contrôle** : toute modification est recontrôlée (erreurs en rouge, alertes en orange). Une journée peut être verrouillée pour être conservée lors d'une nouvelle génération.
10. **Compteurs annuels** : heures et objectif 1607 h au prorata, dimanches, repos supplémentaires, week-ends libres par trimestre, semaines > 42 h, semaines de 6 jours, fériés, jours dérogatoires.

## Règles contrôlées

| Thème | Règle |
|---|---|
| Amplitude | 12 h max (coupure comprise), 8 h si début avant 7 h (MER / HSC), 13 h en dérogatoire |
| Journée | 3 h min (5 h pour un annualisé), 10 h effectives max (12 h dérogatoire) |
| Coupure | une seule, 30 min à 1 h (2 h sur demande), départ entre 11 h et 14 h |
| Repos | 11 h entre deux journées (9 h dérogatoire), 2 jours de repos par semaine, 6 jours consécutifs max |
| Semaine | 5 jours (6 jours : 6 fois/an, jamais 2 de suite), 42 h max, 44 h 8 fois/an et 2 semaines consécutives max, 48 h absolu |
| Présence minimale | 29 h / 5 j, 24 h / 4 j, 18 h / 3 j, 12 h / 2 j, 5 h / 1 j |
| Temps partiel annualisé | ± 10 % de l'horaire contrat |
| Semaine à 0 | après le 31 octobre, uniquement avec l'accord du collaborateur |
| Dimanche | volontariat, roulement équitable, repos pris du lundi au samedi de la même semaine, 1 dimanche libre par mois, 12 par an |
| Week-ends | 12 non travaillés par an, 2 à 4 par trimestre (CP compris) |
| Jours fériés | volontariat |
| Contreparties | majoration 150 % le dimanche, 200 % un dimanche férié ; repos supplémentaires 0,5 / 1 / 1,5 j |

Tous les seuils sont regroupés dans `js/rules.js` (objet `REGLES`).

## Utilisation

En ligne : **https://hossevincent-hue.github.io/planning-magasin/** (mis à jour automatiquement à chaque modification de la branche `main`).

Hors ligne : aucune installation, ouvrez `index.html` dans un navigateur (Chrome, Edge, Firefox, Safari).

- Téléchargez le dépôt (bouton **Code → Download ZIP**), décompressez-le et double-cliquez sur `index.html`.
- Les données sont enregistrées dans le navigateur de l'ordinateur. Utilisez **Paramètres → Exporter une sauvegarde** pour les conserver ou les transmettre, et **Restaurer une sauvegarde** pour les recharger.
- Au premier lancement, un jeu de démonstration (10 collaborateurs) est chargé. Remplacez-le par votre équipe (**Équipe**, import CSV possible) et vos enjeux (**Enjeux du jour**).

### Formats d'import CSV (séparateur `;` ou `,`)

Enjeux :
```
date;ca;montant_commande;passages_caisse
04/01/2027;11500;3500;320
```

Équipe (type : `module`, `annualise`, `partiel`, `fin_semaine`) :
```
nom;activite;competences;contrat_h;type;volontaire_dimanche
Martin Alice;VEN;CAI/MER;35;module;oui
```

## Structure

| Fichier | Rôle |
|---|---|
| `js/dates.js` | dates, semaines ISO, jours fériés |
| `js/rules.js` | règles sociales, contrôle d'une semaine, compteurs annuels |
| `js/besoins.js` | activités et conversion des enjeux en besoin par quart d'heure |
| `js/generator.js` | génération automatique d'une ou plusieurs semaines |
| `js/store.js` | sauvegarde, import / export, données de démonstration |
| `js/app.js` | interface |
| `tests/` | tests des règles et du générateur (`npm test`, Node 18+) |

## Hypothèses à valider

- Les semaines non saisies dans l'outil comptent comme des week-ends et dimanches non travaillés.
- Un jour de congé compte pour 1/5 de l'horaire contrat dans le total de la semaine.
- La pause rémunérée (10 / 20 min) est incluse dans le temps de travail effectif et n'est pas planifiée comme coupure.

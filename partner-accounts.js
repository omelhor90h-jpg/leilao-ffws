const laff = require("./data/laff.json");
const futuryRoster = [
 {nick:"pedroW",role:"Analista",badge:false,profileTeams:["Influence Rage","DUX Invictus"]},
 ...laff.players.filter(p=>p.team==="FUTURY").map(p=>({nick:p.n,role:"Jogador",photo:p.photo})),
 ...laff.coaches.filter(p=>p.team==="FUTURY").map(p=>({nick:p.n,role:"Coach",photo:p.photo})),
 {nick:"BAN",role:"Analista",photo:"/futury/BAN.jpg"},
 {nick:"TN",role:"Analista",photo:"/futury/TN.png"},
 {nick:"GABINO",role:"Coach",photo:"/futury/GABINO.jpg"},
 {nick:"FIXA",role:"Coach",photo:"/futury/FIXA.jpg"},
 {nick:"BABALU",role:"Jogador",photo:"/futury/BABALU.jpg"},
 {nick:"PAOLLO",role:"CEO",photo:"/futury/PAOLLO.jpg"},
 {nick:"PSI WESLEY",role:"Psicólogo"},
 {nick:"Jotaa",role:"Membro"},
 {nick:"GUI7",role:"Manager"}
];
const key = a => String(a?.nick || "").normalize("NFC").toLowerCase();
const members = new Set(futuryRoster.map(key));
const isManager = a => key(a)==="gui7" && a.role==="Manager" && (!a.custom || a.tag==="FT");
const isMarinho = a => key(a)==="luan marinho" && a.custom && a.tag==="LM" && a.role==="Dono da Liga Marinho";
const partnerMega = a => !!a?.active && ((!a.custom && members.has(key(a))) || isManager(a) || isMarinho(a));
module.exports = {futuryRoster, partnerMega, isManager, isMarinho};

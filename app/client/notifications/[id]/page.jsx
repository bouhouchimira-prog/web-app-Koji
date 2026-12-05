"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { ClientTopbar, CHARTE_CLIENT } from "../../../../components/ClientTopbar";
import { ClientNotifIcone } from "../../../../components/ClientNotifIcone";
import { actionsNotification, cleFil, detailNotification, estPourClient, quandDetail, titreCourt, CE_QUE_KOJI_ENVOIE, OU_LES_RETROUVER } from "../../../../lib/notifications-client";
import "../../cli03.css";
import { LienConnexionRetour } from "../../../../components/LienConnexionRetour";
import { compteClient } from "../../../../lib/compte-client-navigateur";
import { nomFichierIcs, telechargerIcs, visiteIcs } from "../../../../lib/agenda-ics";
import { PrevenirSupport } from "../../../../components/PrevenirSupport";

// Koji Client · détail d'une notification (maquette CLI-04) : le fait en
// Shippori Mincho, l'objet, UN bouton marine vers l'action réelle et, si un
// fil existe avec l'entreprise, « Poser une question à l'entreprise ».

export default function NotificationDetail() {
  const { id } = useParams();
  const [etat, setEtat] = useState("chargement"); // chargement | pret | introuvable | erreur | deconnecte
  const [notif, setNotif] = useState(null);
  const [fils, setFils] = useState(new Set());
  const [projets, setProjets] = useState(new Map());
  // « Réessayer » (maquette PRO-19, audit n° 67) relance la lecture.
  const [essai, setEssai] = useState(0);

  useEffect(() => {
    const opt = { credentials: "same-origin" };
    // Audit n° 6 : sans copie dans le navigateur, le site dit si la session vaut.
    compteClient()
      .then((compte) => (compte?.id
        ? Promise.all([
          fetch("/api/notifications", opt).then((r) => r.json()),
          fetch("/api/client/messages", opt).then((r) => r.json()).catch(() => ({ conversations: [] }))
        ])
        : null))
      .then((lus) => {
        if (!lus) { setEtat("deconnecte"); return; }
        const [data, messages] = lus;
        const n = (data.notifications || []).find((x) => x.id === decodeURIComponent(String(id)) && estPourClient(x));
        const conversations = messages.conversations || [];
        setFils(new Set(conversations.map((c) => cleFil(c.offerId, c.entrepriseUserId))));
        setProjets(new Map(conversations.map((c) => [c.offerId, c.offre?.titre || ""])));
        if (!n) { setEtat("introuvable"); return; }
        setNotif(n);
        setEtat("pret");
        if (!n.read) {
          fetch("/api/notifications", { method: "PATCH", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ id: n.id, action: "read" }) }).catch(() => {});
        }
      })
      .catch(() => setEtat("erreur"));
  }, [id, essai]);

  if (etat === "deconnecte") {
    return (
      <div className={`${CHARTE_CLIENT} kc sans-barre`}>
        <header className={`${CHARTE_CLIENT} kc-bar`} style={{ display: "flex" }}>
          <div><strong>Notification</strong><small>connexion nécessaire</small></div>
        </header>
        <main className="kc-m">
          <div className="kc-body" style={{ maxWidth: 520 }}>
            <p className="kc-p">Connectez-vous pour lire cette notification.</p>
            <LienConnexionRetour />
          </div>
        </main>
      </div>
    );
  }

  const actions = notif ? actionsNotification(notif, fils) : null;
  const projet = notif?.offerId ? projets.get(notif.offerId) : "";
  const quand = notif ? quandDetail(notif.createdAt) : "";
  const sous = notif ? [notif.entrepriseName, quand].filter(Boolean).join(" · ") : "";

  const plus = notif ? detailNotification(notif) : null;
  const detail = etat === "pret" ? (
    <div className="kc3-det">
      <div className="kc3-dh">
        <ClientNotifIcone type={notif.type} grande />
        <h3>{notif.title || "Notification"}</h3>
        {plus.texte ? <p className="kc-p">{plus.texte}</p> : null}
      </div>
      {plus.objet ? (
        <div className="kc3-row fixe">
          <div><strong>{plus.objet.titre}</strong>{plus.objet.detail ? <small>{plus.objet.detail}</small> : null}</div>
        </div>
      ) : null}
      {plus.ecart ? (
        plus.ecart.lien ? (
          <Link className="kc3-row" href={plus.ecart.lien}>
            <div><strong>{plus.ecart.titre}</strong>{plus.ecart.detail ? <small>{plus.ecart.detail}</small> : null}</div>
            <span className="chev" aria-hidden="true">›</span>
          </Link>
        ) : (
          <div className="kc3-row fixe"><div><strong>{plus.ecart.titre}</strong><small>{plus.ecart.detail}</small></div></div>
        )
      ) : null}
      {!plus.objet && (projet || notif.taskLabel) ? (
        <div className="kc3-row fixe">
          <div>
            <strong>{projet ? "Projet" : "Ouvrage"}</strong>
            <small>{projet || notif.taskLabel}</small>
          </div>
        </div>
      ) : null}
      <Link className="kc-btn" href={actions.principale.lien}>{actions.principale.libelle}</Link>
      {actions.question ? <Link className="kc-sec" href={actions.question.lien}>{actions.question.libelle}</Link> : null}
      {/* Visite confirmée : « Ajouter à mon agenda » (fichier .ics). */}
      {notif.type === "visite.confirmee" && notif.rdvDate && new Date(notif.rdvDate).getTime() > Date.now() ? (
        <button type="button" className="kc-sec" onClick={() => telechargerIcs(visiteIcs({ uid: `${notif.offerId}-${notif.entrepriseUserId}-${notif.rdvDate}`, debut: notif.rdvDate, titre: `Visite · ${notif.entrepriseName || "entreprise"}`, lieu: notif.lieu || "", description: projet || "" }), nomFichierIcs(notif.rdvDate))}>Ajouter à mon agenda</button>
      ) : null}
      {plus.rappel ? <p className="kc-n">{plus.rappel}</p> : null}
    </div>
  ) : etat === "introuvable" ? (
    <>
      <p className="kc-p">Cette notification n'existe plus.</p>
      <Link className="kc-sec" href="/client/notifications">Toutes les notifications</Link>
    </>
  ) : etat === "erreur" ? (
    <>
      <p className="kc-p">La notification n'a pas pu être chargée.</p>
      <button type="button" className="kc-sec" onClick={() => { setEtat("chargement"); setEssai((n) => n + 1); }}>Réessayer</button><PrevenirSupport />
    </>
  ) : (
    <p className="kc-s">Chargement…</p>
  );

  return (
    <div className={`${CHARTE_CLIENT} kc`}>
      <ClientTopbar titre={notif ? titreCourt(notif) : "Notification"} sousTitre={sous} backHref="/client/notifications" />
      <main className="kc-m">
        {/* Ordinateur */}
        <div className="kc-d">
          <div className="kc3-nh">
            <div>
              <Link href="/client/notifications" className="kc-ey">‹ Notifications</Link>
              <h1 className="kc-h">{notif ? titreCourt(notif) : "Notification"}</h1>
            </div>
            {sous ? <span className="kc-ey">{sous}</span> : null}
          </div>
          <div className="kc3-cols large">
            <div className="kc3-pan" style={{ maxWidth: 640 }}>{detail}</div>
            <aside className="kc3-a">
              <h3>Ce que Koji vous envoie</h3>
              <p>{CE_QUE_KOJI_ENVOIE}</p>
              <h3>Où les retrouver</h3>
              <p>{OU_LES_RETROUVER}</p>
            </aside>
          </div>
        </div>

        {/* Téléphone */}
        <div className="kc-t kc-body">{detail}</div>
      </main>
    </div>
  );
}

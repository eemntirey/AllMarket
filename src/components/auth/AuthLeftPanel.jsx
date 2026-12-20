import React from 'react';
import { Link } from 'react-router-dom';

const AuthLeftPanel = ({ brandLink = '/' }) => {
  return (
    <div className="auth-login__context-inner">
      <div className="auth-login__brand-row">
        <Link to={brandLink} className="auth-login__brand" aria-label="ERP Pro accueil">
          <span className="auth-login__brand-mark" aria-hidden="true">EP</span>
          <span className="auth-login__brand-name">ERP Pro</span>
        </Link>
      </div>

      <div className="auth-login__context-content">
        <h1 id="auth-login-context-title">
          Pilotez votre activité sans friction.
        </h1>
        <p className="auth-login__context-copy">
          Ventes, stock et facturation réunis dans un espace clair.
        </p>

        <dl className="auth-login__metrics" aria-label="Modules clés">
          <div>
            <dt>Ventes</dt>
            <dd>Commandes et encaissements</dd>
          </div>
          <div>
            <dt>Stock</dt>
            <dd>Seuils et réapprovisionnement</dd>
          </div>
          <div>
            <dt>Factures</dt>
            <dd>Devis et suivi clients</dd>
          </div>
        </dl>
      </div>

      <footer className="auth-login__context-footer">
        <span>© {new Date().getFullYear()} ERP Pro</span>
        <span>Antananarivo, Madagascar</span>
      </footer>
    </div>
  );
};

export default AuthLeftPanel;

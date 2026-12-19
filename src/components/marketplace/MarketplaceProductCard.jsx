// src/components/marketplace/MarketplaceProductCard.jsx
import React from 'react';
import { Link } from 'react-router-dom';
import {
  MARKETPLACE_CATEGORIES,
  formatAriary,
  formatTierRange,
  lowestPrice,
  moqLabel,
  pluralizeUnit,
} from '../../data/marketplaceMock';
import ProductImage from './ProductImage';

const MarketplaceProductCard = ({ product, onOrder, onContact }) => {
  const category = MARKETPLACE_CATEGORIES.find((entry) => entry.id === product.category);
  const isReady = /prêt/i.test(product.badge || '');
  const productLink = product.source === 'api' && product.id ? `/produits/${product.id}` : null;

  return (
    <article className="mkt-product">
      <div className="mkt-product__media">
        {productLink ? (
          <Link to={productLink} aria-label={product.nom}>
            <ProductImage
              src={product.image}
              alt={product.nom}
              icon={category?.icon}
              className="mkt-product__thumb"
            />
          </Link>
        ) : (
          <ProductImage
            src={product.image}
            alt={product.nom}
            icon={category?.icon}
            className="mkt-product__thumb"
          />
        )}
        <span className={`mkt-badge ${isReady ? 'mkt-badge--ready' : 'mkt-badge--order'}`}>
          <i className={`ti ${isReady ? 'ti-checks' : 'ti-clock-hour-4'}`} aria-hidden="true" />
          {product.badge}
        </span>
      </div>

      <div className="mkt-product__body">
        <span className="mkt-product__cat">{category?.label || 'Sélection B2B'}</span>
        <h3 className="mkt-product__name">
          {productLink ? <Link to={productLink}>{product.nom}</Link> : product.nom}
        </h3>

        <div className="mkt-product__supplier">
          <span className="mkt-product__supplier-name">
            <i className="ti ti-building-store" aria-hidden="true" />
            {product.supplier?.nom}
            {product.supplier?.verified && (
              <i
                className="ti ti-rosette-discount-check mkt-verified"
                title="Grossiste vérifié"
                aria-label="Grossiste vérifié"
              />
            )}
          </span>
          <span className="mkt-product__location">
            <i className="ti ti-map-pin" aria-hidden="true" />
            {product.supplier?.location}
          </span>
        </div>

        <div className="mkt-product__pricing">
          <div className="mkt-product__price">
            <span>Dès</span>
            <strong>{formatAriary(lowestPrice(product))}</strong>
            <small>/ {product.unit}</small>
          </div>
          <ul className="mkt-product__tiers">
            {product.price_tiers?.map((tier, index) => (
              <li key={tier.min}>
                <span>
                  {formatTierRange(product.price_tiers, index)}{' '}
                  {pluralizeUnit(product.unit, 2)}
                </span>
                <b>{formatAriary(tier.price)}</b>
              </li>
            ))}
          </ul>
        </div>

        <div className="mkt-product__meta">
          <span>
            <i className="ti ti-stack-2" aria-hidden="true" />
            {moqLabel(product)}
          </span>
          <span>
            <i className="ti ti-truck" aria-hidden="true" />
            {product.delivery}
          </span>
        </div>

        <div className="mkt-product__actions">
          <button
            type="button"
            className="mkt-btn mkt-btn--primary mkt-btn--sm"
            onClick={() => onOrder(product)}
          >
            <i className="ti ti-shopping-cart-plus" aria-hidden="true" />
            Commander
          </button>
          <button
            type="button"
            className="mkt-btn mkt-btn--ghost mkt-btn--sm"
            onClick={() => onContact(product)}
          >
            <i className="ti ti-message-2" aria-hidden="true" />
            Contacter le fournisseur
          </button>
        </div>
      </div>
    </article>
  );
};

export default MarketplaceProductCard;

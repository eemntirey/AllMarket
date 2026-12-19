// src/components/marketplace/ProductImage.jsx
// Visuel produit avec repli élégant si l'image distante est indisponible.
import React, { useEffect, useState } from 'react';

const ProductImage = ({ src, alt, icon = 'ti-package', className = '' }) => {
  const [failed, setFailed] = useState(!src);

  useEffect(() => {
    setFailed(!src);
  }, [src]);

  return (
    <div className={`mkt-thumb ${className}`.trim()}>
      {!failed && src ? (
        <img src={src} alt={alt} loading="lazy" onError={() => setFailed(true)} />
      ) : (
        <div className="mkt-thumb__fallback" aria-hidden="true">
          <i className={`ti ${icon}`} />
          <span>Visuel produit</span>
        </div>
      )}
    </div>
  );
};

export default ProductImage;

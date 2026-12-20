-- MySQL 8.0 refuse de modifier une colonne parente référencée par une clé
-- étrangère (ERROR 1833), alors que MariaDB l'autorise : on détache les deux
-- contraintes qui pointent vers products(id), on bascule la colonne en
-- AUTO_INCREMENT, puis on remet les contraintes à l'identique.
ALTER TABLE order_items DROP FOREIGN KEY fk_order_items_product;
ALTER TABLE sale_items DROP FOREIGN KEY fk_sale_items_product;
ALTER TABLE products MODIFY id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT;
ALTER TABLE order_items
  ADD CONSTRAINT fk_order_items_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL;
ALTER TABLE sale_items
  ADD CONSTRAINT fk_sale_items_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL;

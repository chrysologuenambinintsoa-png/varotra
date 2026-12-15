import { convertFileSrc } from "@tauri-apps/api/core";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icons } from "@/components/icons";

export function ProductImage(props: { path: string | null; alt: string; className: string }) {
  return (
    <div
      className={`product-image-frame ${props.className}${props.path ? " has-image" : ""}`}
      role="img"
      aria-label={props.alt}
    >
      <span className="product-image-fallback" aria-hidden="true">
        <FontAwesomeIcon icon={Icons.products} />
      </span>
      {props.path && (
        <img
          className="product-image-content"
          src={convertFileSrc(props.path)}
          alt=""
          loading="lazy"
          onError={(event) => {
            event.currentTarget.hidden = true;
            event.currentTarget.parentElement?.classList.remove("has-image");
          }}
        />
      )}
    </div>
  );
}

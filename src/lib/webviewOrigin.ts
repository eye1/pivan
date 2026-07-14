const PIVAN_DEVELOPMENT_HOST = "pivan.localhost";

export type WebviewOriginIdentity = {
  href: string;
  origin: string;
  protocol: string;
  hostname: string;
  mode: "development" | "production" | "unexpected";
  pivanIdentifiable: boolean;
};

type LocationIdentity = Pick<Location, "href" | "origin" | "protocol" | "hostname">;

export function getWebviewOriginIdentity(location: LocationIdentity): WebviewOriginIdentity {
  const production = location.protocol === "pivan:" && location.hostname === "localhost";
  const development =
    (location.protocol === "http:" || location.protocol === "https:") &&
    location.hostname === PIVAN_DEVELOPMENT_HOST;

  return {
    href: location.href,
    origin: location.origin,
    protocol: location.protocol,
    hostname: location.hostname,
    mode: production ? "production" : development ? "development" : "unexpected",
    pivanIdentifiable: production || development,
  };
}

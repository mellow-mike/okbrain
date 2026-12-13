// Types for Bun text imports of the GUI assets (served by api.ts and embedded
// into the compiled binary; HTML text imports are checked in api.ts).
declare module "*.css" {
  const text: string;
  export default text;
}
declare module "*/app.js" {
  const text: string;
  export default text;
}
declare module "*/settings.js" {
  const text: string;
  export default text;
}
declare module "*/advanced-settings.js" {
  const text: string;
  export default text;
}
declare module "*/graph-view.js" {
  const text: string;
  export default text;
}
declare module "*/mcp-settings.js" {
  const text: string;
  export default text;
}
declare module "*/coding.js" {
  const text: string;
  export default text;
}
declare module "*/coding-preview.js" {
  const text: string;
  export default text;
}
declare module "*/coding-standalone.js" {
  const text: string;
  export default text;
}
declare module "*/coding-evaluation.js" {
  const text: string;
  export default text;
}
declare module "*/github.js" {
  const text: string;
  export default text;
}
declare module "*/notion.js" {
  const text: string;
  export default text;
}
declare module "*/live-sources.js" {
  const text: string;
  export default text;
}
declare module "*/accounts.js" {
  const text: string;
  export default text;
}
declare module "*/focused-map.js" {
  const text: string;
  export default text;
}
declare module "*/knowledge.js" {
  const text: string;
  export default text;
}
declare module "*/knowledge-views.js" {
  const text: string;
  export default text;
}
declare module "*/computation.js" {
  const text: string;
  export default text;
}
declare module "*/icons.js" {
  const text: string;
  export default text;
}
declare module "*/loader.js" {
  const text: string;
  export default text;
}
declare module "*/shell.js" {
  const text: string;
  export default text;
}
declare module "*/setup.js" {
  const text: string;
  export default text;
}
declare module "*/work.js" {
  const text: string;
  export default text;
}
declare module "*/work-more.js" {
  const text: string;
  export default text;
}
// `with { type: "file" }`: a path — on disk in dev, in the binary once compiled.
declare module "*.woff2" {
  const path: string;
  export default path;
}
declare module "*.txt" {
  const text: string;
  export default text;
}

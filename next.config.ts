import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // This app lives in a subfolder of another Next project (temporarily, until it
  // migrates to its own repo). Pin the Turbopack/workspace root here so Next
  // doesn't walk up to the parent's lockfile and pull in the parent's files.
  turbopack: {
    root: path.join(__dirname),
  },
};

export default nextConfig;

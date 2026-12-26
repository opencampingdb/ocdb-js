import { expect, it } from "vitest";
import { ATTRIBUTION as fromFeedback } from "../src/feedback/index.js";
import { ATTRIBUTION as fromPlaces } from "../src/places/index.js";

it("both halves give the line the data repository asks for (docs/connecting/attribution.md)", () => {
  expect(fromPlaces).toBe("© OpenStreetMap contributors, Open Camping DB. Addresses: G-NAF and suburb boundaries © Geoscape Australia");
  expect(fromFeedback).toBe(fromPlaces);
});

# Places

`cities.tsv.gz` is how Platen knows that a photo was taken in Lisbon without
asking anyone: every town with more than 15,000 people, where it is, and what
it is called.

It is made from [GeoNames](https://www.geonames.org/)' `cities15000` list, used
under the [Creative Commons Attribution 4.0 licence](https://creativecommons.org/licenses/by/4.0/).
Changed from the original: districts and abandoned places are left out, only
names in the Latin alphabet are kept, a few cities have their English name, and
states and countries are written out.

To bring it up to date, see `server/src/tools/build-places.ts`.

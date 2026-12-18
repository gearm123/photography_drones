-- Profile photo bytes live in Netlify Blobs; this row holds the version used to bust caches.
CREATE TABLE photographer_photos (
  photographer_id bigint PRIMARY KEY,
  version bigint NOT NULL,
  content_type text NOT NULL
);

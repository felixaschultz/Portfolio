import { defineField, defineType } from "sanity";

export const homeFavoritePhoto = defineType({
  name: "homeFavoritePhoto",
  title: "Favorite photo",
  type: "object",
  fields: [
    defineField({
      name: "gallery",
      title: "Gallery",
      type: "reference",
      to: [{ type: "gallery" }],
    }),
    defineField({
      name: "imageKey",
      title: "Image key",
      type: "string",
    }),
    defineField({
      name: "framing",
      title: "Card crop",
      description: "Adjust in Studio under Home page → favorite photos (drag preview + zoom).",
      type: "object",
      fields: [
        defineField({ name: "x", type: "number", hidden: true }),
        defineField({ name: "y", type: "number", hidden: true }),
        defineField({ name: "width", type: "number", hidden: true }),
        defineField({ name: "height", type: "number", hidden: true }),
      ],
    }),
    defineField({
      name: "stackPose",
      title: "Stack fold",
      description: "Tilt and offset for this card in the home page stack.",
      type: "object",
      fields: [
        defineField({ name: "rotate", type: "number", hidden: true }),
        defineField({ name: "offsetX", type: "number", hidden: true }),
        defineField({ name: "offsetY", type: "number", hidden: true }),
        defineField({ name: "scale", type: "number", hidden: true }),
      ],
    }),
    defineField({ name: "flickrAlbumId", title: "Flickr album ID", type: "string", hidden: true }),
    defineField({ name: "flickrPhotoId", title: "Flickr photo ID", type: "string", hidden: true }),
    defineField({ name: "flickrServer", title: "Flickr server", type: "string", hidden: true }),
    defineField({ name: "flickrSecret", title: "Flickr secret", type: "string", hidden: true }),
    defineField({ name: "flickrPhotoUrl", title: "Flickr photo URL (best available)", type: "string", hidden: true }),
    defineField({ name: "flickrThumbUrl", title: "Flickr photo URL (small)", type: "string", hidden: true }),
    // Photo library (photo-api.felix-schultz.dk) — public albums only; URLs are permanent.
    defineField({ name: "libraryAlbumSlug", title: "Library album", type: "string", hidden: true }),
    defineField({ name: "libraryAlbumTitle", title: "Library album title", type: "string", hidden: true }),
    defineField({ name: "libraryPhotoId", title: "Library photo ID", type: "string", hidden: true }),
    defineField({ name: "libraryPhotoUrl", title: "Library photo URL (large)", type: "string", hidden: true }),
    defineField({ name: "librarySrcSet", title: "Library photo srcset", type: "string", hidden: true }),
    defineField({ name: "libraryThumbUrl", title: "Library photo URL (small)", type: "string", hidden: true }),
    defineField({ name: "libraryBlurUrl", title: "Library blur placeholder", type: "string", hidden: true }),
    defineField({ name: "libraryAlt", title: "Library alt text", type: "string", hidden: true }),
  ],
});

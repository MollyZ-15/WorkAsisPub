const fs = require('node:fs');

module.exports = async () => require('postcss')([require('@tailwindcss/postcss')()]).process(
  fs.readFileSync('app/globals.css', 'utf8').replace('@import "tailwindcss";', '@import "tailwindcss" source(none); @source "../components";'),
  { from: 'app/globals.css' },
);

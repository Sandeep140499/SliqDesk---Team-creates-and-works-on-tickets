import SwaggerParser from '@apidevtools/swagger-parser';

await SwaggerParser.validate('openapi.json', {
  resolve: { external: false },
});
console.log('OpenAPI document is valid.');

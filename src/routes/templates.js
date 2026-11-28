'use strict';

const express = require('express');
const { createTemplateController } = require('../controllers/templateController');

function createTemplateRoutes({ db, sseService }) {
  const router = express.Router();
  const controller = createTemplateController({ db, sseService });

  router.get('/', controller.list);
  router.post('/', controller.create);
  router.put('/:id', controller.update);
  router.delete('/:id', controller.remove);

  return router;
}

module.exports = { createTemplateRoutes };

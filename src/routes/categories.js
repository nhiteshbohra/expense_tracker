'use strict';

const express = require('express');
const { createCategoryController } = require('../controllers/categoryController');

function createCategoryRoutes({ db, sseService }) {
  const router = express.Router();
  const controller = createCategoryController({ db, sseService });

  router.get('/', controller.list);
  router.post('/', controller.create);
  router.put('/:id', controller.update);
  router.delete('/:id', controller.remove);

  return router;
}

module.exports = { createCategoryRoutes };

const express = require('express');
const { createApp } = require('./create-app');
const { config } = require('./config');
const { connect } = require('./db');

const elapsedMs = (startedAt) =>
  Number(process.hrtime.bigint() - startedAt) / 1e6;

const app = createApp({
  express,
  ensureDatabase(_req, res, next) {
    const overviewHistoryTiming = res.locals.overviewHistoryTiming;
    const connectStartedAt = overviewHistoryTiming
      ? process.hrtime.bigint()
      : undefined;

    connect(config().mongoUri).then(() => {
      if (connectStartedAt) {
        overviewHistoryTiming.dbConnectMs = elapsedMs(connectStartedAt);
      }
      next();
    }, next);
  },
});

module.exports = app;

import database from '../../../database/database';
import logger from '../../logger';
import {getRandomFloatInclusive, logError} from './utils';
import ExchangeApi from '../../../api/exchange-api';
import config from '../../../config/config';


export class BotStrategy {

    constructor(strategy, symbol, orderTTL, name) {
        this.strategy            = strategy;
        this.symbol              = symbol;
        this.orderTTL            = orderTTL;
        this.logger              = logger.getLogger(name);
        this.lastRunTimestamp    = strategy.last_run_timestamp;
        this.lastRunStatus       = strategy.last_run_status;
        this.waitTime            = 1;
        this.symbolConfig        = config.EXCHANGE_CONFIG[this.symbol.toLowerCase()];
        this.externalPriceSource = undefined;
        this.unansweredOrders    = [];
        this.running             = false;
    }

    setWaitTime(waitTime) {
        this.waitTime = waitTime;
    }

    setExternalPriceSource(externalPriceSource) {
        this.externalPriceSource = externalPriceSource;
    }

    setUnansweredOrders(unansweredOrders) {
        this.unansweredOrders = unansweredOrders;
    }

    getExternalPrice(source, ticker) {
        return this.externalPriceSource?.[source]?.[ticker.toLowerCase()];
    }

    shouldTryRun() {
        const runProbability = this.strategy.extra_config.run_probability;
        if (runProbability === undefined || !Number.isFinite(runProbability)) {
            return true;
        }

        return Math.random() <= runProbability / 100.;
    }

    _getAmount() {
        const amount    = this.strategy.amount;
        const variation = this.strategy.extra_config.amount_variation;
        if (!variation) {
            return amount;
        }
        return getRandomFloatInclusive(amount - variation, amount + variation, this.symbolConfig.order_size_float_precision);
    }

    fetchLastRunTimestampAndUpdateState() {
        const strategyRepository = database.getRepository('strategy');
        return strategyRepository.get({strategy_id: this.strategy.strategy_id})
                                 .then(strategy => {
                                     if (strategy && !!strategy.last_run_timestamp) {
                                         this.lastRunTimestamp = strategy.last_run_timestamp;
                                         this.lastRunStatus    = strategy.last_run_status;
                                     }
                                     else {
                                         this.lastRunTimestamp = Math.floor(Date.now() / 1000) - this.waitTime;
                                         this.lastRunStatus    = 1;
                                     }
                                 })
                                 .then(() => strategyRepository.upsert({
                                     strategy_id       : this.strategy.strategy_id,
                                     last_run_timestamp: this.lastRunTimestamp,
                                     last_run_status   : this.lastRunStatus
                                 })).then(_ => _).catch(_ => _);
    }

    /**
     * the orders this strategy places on this turn, [] for none
     */
    _getOrders(orderBook, pricePrecision) {
        throw new Error('You must to implement the method _getOrders!');
    }

    /**
     * one turn. However it ends, the strategy is free to take the next one
     */
    async run(orderBook) {
        if (!this.lastRunTimestamp) {
            return this.fetchLastRunTimestampAndUpdateState();
        }
        else if (this.running || this.lastRunTimestamp + this.waitTime > Math.floor(Date.now() / 1000)) {
            return;
        }

        if (!this.shouldTryRun()) {
            // skip this execution
            this.lastRunTimestamp = Math.floor(Date.now() / 1000);
            return;
        }

        if (!this.symbolConfig) {
            return;
        }

        this.running = true;
        let status   = 1;
        try {
            const orders = this._getOrders(orderBook, this.symbolConfig.order_price_float_precision);
            if (orders.length > 0 && await this._isWithinBudget(orders)) {
                await this._placeOrders(orders);
            }
        }
        catch (e) {
            status = 0;
            logError(this.logger, e);
        }

        this.lastRunTimestamp = Math.floor(Date.now() / 1000);
        this.lastRunStatus    = status;
        this.running          = false;
        return database.getRepository('strategy').upsert({
            strategy_id       : this.strategy.strategy_id,
            last_run_timestamp: this.lastRunTimestamp,
            last_run_status   : this.lastRunStatus
        }).then(_ => _).catch(_ => _);
    }

    /**
     * amount_traded is what this strategy's orders filled plus what its open
     * orders still hold: read from the database on each turn, as an order that
     * closes unfilled gives its amount back there (BotEngine.closeOrder)
     */
    async _isWithinBudget(orders) {
        const strategy = await database.getRepository('strategy').get({strategy_id: this.strategy.strategy_id});
        return (strategy?.amount_traded || 0) + orders.reduce((amount, o) => amount + o.size, 0) <= this.strategy.total_budget;
    }

    async _placeOrders(orders) {
        const strategyRepository = database.getRepository('strategy');
        const orderRepository    = database.getRepository('order');
        const symbol             = this.symbol.toUpperCase();
        const exchangeId         = this.strategy.exchange_id;
        const strategyId         = this.strategy.strategy_id;
        const insertedOrders     = [];
        const saveOrder          = (order, orderTTL) => orderRepository.upsert(exchangeId, order.order_id, order.price, order.size, 0, 'ACTIVE', order.action.toUpperCase(), 'GTC', symbol, Math.floor(order.timestamp / 1000), orderTTL, 1, strategyId);
        // an order that may be in the book without its number here: its amount
        // stays used, and BotEngine cancels it if it shows up
        const lookFor            = order => this.unansweredOrders.push({
            exchange_id: exchangeId,
            strategy_id: strategyId,
            symbol,
            action     : order.action.toUpperCase(),
            price      : order.price,
            size       : order.size,
            timestamp  : order.timestamp
        });

        for (const {order_ttl: orderTTL = this.orderTTL, ...newOrder} of orders) {
            const order = {
                ...newOrder,
                timestamp: Date.now()
            };
            await strategyRepository.addAmountTraded(strategyId, order.size);
            try {
                order.order_id = (await ExchangeApi.get(exchangeId).insertOrder(symbol, order)).order_id;
            }
            catch (e) {
                e.unanswered ? lookFor(order) : await strategyRepository.addAmountTraded(strategyId, -order.size);
                // both orders or none: the one already placed closes now
                await Promise.all(insertedOrders.map(insertedOrder => saveOrder(insertedOrder, 0)));
                throw e;
            }
            insertedOrders.push(order);
            await saveOrder(order, orderTTL).catch(e => {
                lookFor(order);
                throw e;
            });
        }
    }

}

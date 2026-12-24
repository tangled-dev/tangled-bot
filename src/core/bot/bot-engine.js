import task from '../task';
import ExchangeApi from '../../api/exchange-api';
import database from '../../database/database';
import {BotStrategyConstant} from './strategy/bot-strategy-constant';
import {BotStrategyPriceChange} from './strategy/bot-strategy-price-change';
import async from 'async';
import logger from '../logger';
import {logError} from './strategy/utils';
import _ from 'lodash';
import {BotStrategySpread} from './strategy/bot-strategy-spread';
import FiatleakApi from '../../api/fiatleak-api';


class BotEngine {

    static MLX_USDC = 'mlx_usdc';
    static POL_USDC = 'pol_usdc';
    static ETH_USDC = 'eth_usdc';
    static BTC_USDC = 'btc_usdc';
    static XRP_USDC = 'xrp_usdc';
    static SOL_USDC = 'sol_usdc';

    static SUPPORTED_TRADING_PAIRS_BY_EXCHANGE = {
        'fiatleak': [
            BotEngine.MLX_USDC,
            BotEngine.POL_USDC,
            BotEngine.ETH_USDC,
            BotEngine.BTC_USDC,
            BotEngine.XRP_USDC,
            BotEngine.SOL_USDC
        ],
        'tangled' : [BotEngine.MLX_USDC]
    };

    static EXTERNAL_PRICE = {
        fiatleak: {}
    };

    constructor() {
        this.initialized      = false;
        this.orderBooks       = {};
        this.unansweredOrders = [];
        this._initializeExchangeSymbolsValues(this.orderBooks, undefined);
        this._updateExternalPriceSources();
    }

    _updateExternalPriceSources() {
        _.keys(BotEngine.EXTERNAL_PRICE).forEach((source) => {
            if (source === 'fiatleak') {
                _.each(BotEngine.SUPPORTED_TRADING_PAIRS_BY_EXCHANGE.fiatleak, async(tradingPair) => {
                    try {
                        const response = await FiatleakApi.getPrice(tradingPair);
                        let price      = undefined;
                        if (response.message === 'success') {
                            price = response.data.price;
                        }
                        else {
                            this.logger && logError(this.logger, `Error fetching price for ${tradingPair} - response: ${JSON.stringify(response)}`);
                        }
                        BotEngine.EXTERNAL_PRICE.fiatleak[tradingPair] = price;
                    }
                    catch (e) {
                        BotEngine.EXTERNAL_PRICE.fiatleak[tradingPair] = undefined;
                        this.logger && logError(this.logger, `Error fetching price for ${tradingPair} - error: ${e}`);
                    }
                });
            }
        });
        setTimeout(() => this._updateExternalPriceSources(), 30000);
    }

    _initializeExchangeSymbolsValues(ref, value) {
        _.keys(BotEngine.SUPPORTED_TRADING_PAIRS_BY_EXCHANGE).forEach(exchange => {
            _.each(BotEngine.SUPPORTED_TRADING_PAIRS_BY_EXCHANGE[exchange], symbol => {
                if (!ref[exchange]) {
                    ref[exchange] = {};
                }
                if (!ref[exchange][symbol]) {
                    ref[exchange][symbol] = value;
                }
            });
        });
    }

    _applyExchangeSymbols(fun) {
        _.keys(BotEngine.SUPPORTED_TRADING_PAIRS_BY_EXCHANGE).forEach(exchange => {
            _.each(BotEngine.SUPPORTED_TRADING_PAIRS_BY_EXCHANGE[exchange], symbol => {
                fun && fun(exchange, symbol);
            });
        });
    }

    fetchOrderBookTask(exchange, symbol) {
        return ExchangeApi.get(exchange).getOrderBook(symbol)
                          .then(orderBook => {
                              if (![orderBook?.askPrices, orderBook?.askVolumes, orderBook?.bidPrices, orderBook?.bidVolumes].every(Array.isArray)) {
                                  throw Error(`not an order book: ${JSON.stringify(orderBook)}`);
                              }
                              this.orderBooks[exchange][symbol] = orderBook;
                          })
                          .catch(e => {
                              // no strategy runs on a book that is no longer
                              // the exchange's
                              if (this.orderBooks[exchange][symbol] !== null && ExchangeApi.get(exchange).apiKey) {
                                  logError(this.logger, `Error fetching order book for ${exchange} ${symbol} - error: ${e.message}`);
                              }
                              this.orderBooks[exchange][symbol] = null;
                          });
    }

    initialize() {
        if (this.initialized) {
            return;
        }
        this.initialized     = true;
        this.registeredTasks = [];
        this.logger          = logger.getLogger('BotEngine');

        this.logger.debug('bot initialized - v0.1');
        return this.registerTask();
    }

    registerStrategyTask(strategy) {
        if (!strategy) {
            return;
        }
        const taskId          = `bot-strategy-${strategy.strategy_id}`;
        let waitTime;
        let botStrategy;
        strategy.extra_config = JSON.parse(strategy.extra_config);
        if (strategy.strategy_type === 'strategy-constant') {
            waitTime    = strategy.extra_config.time_frequency;
            botStrategy = new BotStrategyConstant(strategy, strategy.symbol, strategy.order_ttl);
        }
        else if (strategy.strategy_type === 'strategy-price-change') {
            waitTime    = strategy.extra_config.time_frame;
            botStrategy = new BotStrategyPriceChange(strategy, strategy.symbol, strategy.extra_config.price_change_percentage, strategy.order_ttl);
        }
        else if (strategy.strategy_type === 'strategy-spread') {
            waitTime = strategy.extra_config.time_frequency;
            try {
                const spreadPercentageFrom = parseFloat(strategy.extra_config.spread_percentage_begin);
                const spreadPercentageTo   = parseFloat(strategy.extra_config.spread_percentage_end);

                botStrategy = new BotStrategySpread(strategy, strategy.symbol, spreadPercentageFrom, spreadPercentageTo, strategy.order_ttl);
            }
            catch (e) {
                return;
            }
        }
        else {
            return;
        }

        if (!waitTime || !Number.isFinite(waitTime) || Number.isNaN(waitTime) || waitTime < 1) {
            return;
        }

        botStrategy.setWaitTime(waitTime);
        botStrategy.setExternalPriceSource(BotEngine.EXTERNAL_PRICE);
        botStrategy.setUnansweredOrders(this.unansweredOrders);

        task.scheduleTask(taskId, async() => {
            const orderBook = this.orderBooks[strategy.exchange_id][strategy.symbol];
            if (!orderBook) {
                return;
            }
            botStrategy.run(orderBook);
        }, 1000, true);
    }

    unRegisterStrategyTask(strategy) {
        task.removeTask(`bot-strategy-${strategy.strategy_id}`);
    }

    reloadStrategyTask(strategy) {
        this.unRegisterStrategyTask(strategy);
        this.registerStrategyTask(strategy);
    }

    /**
     * closes the bot's orders whose time to live is over. What they did not
     * fill goes back to the budget of their strategy
     */
    async orderExpireTask() {
        const now    = Math.floor(Date.now() / 1000);
        const orders = (await database.getRepository('order').list({status: 1}, 'create_date ASC') || [])
            .filter(order => order.timestamp + order.order_ttl < now);

        for (const [exchange, expiredOrders] of _.entries(_.groupBy(orders, 'exchange_id'))) {
            try {
                const activeOrders = new Map((await ExchangeApi.get(exchange).listActiveOrders()).map(order => [
                    String(order.orderId),
                    order
                ]));
                for (const chunk of _.chunk(expiredOrders, 5)) {
                    await Promise.all(chunk.map(order => this.closeOrder(order, activeOrders.get(String(order.order_number)))
                                                             .catch(e => logError(this.logger, `orderExpireTask: ${e.message}`))));
                }
            }
            catch (e) {
                // tried again on the next run
                ExchangeApi.get(exchange).apiKey && logError(this.logger, `orderExpireTask: ${e.message}`);
            }
        }
    }

    /**
     * @param order the bot's own order
     * @param activeOrder the same order in the exchange's book, undefined when
     *     it is no longer there
     */
    async closeOrder(order, activeOrder) {
        const close = (state, orderFilled) => database.getRepository('order')
                                                      .upsert(order.exchange_id, order.order_number, order.price, order.order_size, orderFilled, state, order.action, order.order_type, order.symbol, order.timestamp, order.order_ttl, 2);
        if (!activeOrder) {
            if (order.timestamp + 10 > Math.floor(Date.now() / 1000)) {
                return; // so new that the exchange may not list it yet
            }
            // it filled, or was cancelled by hand: its amount stays used
            return close('CLOSED', order.order_filled);
        }

        await ExchangeApi.get(order.exchange_id).cancelOrder(order.symbol, order.order_number);
        await close('CANCELLED', activeOrder.filled || 0);
        if (order.strategy_id) {
            await database.getRepository('strategy').addAmountTraded(order.strategy_id, (activeOrder.filled || 0) - order.order_size);
        }
    }

    /**
     * cancels the bot's own orders that are in the book and should not be: one
     * it already closed, and one it placed without getting the exchange's
     * answer. Any other order on the account belongs to its owner and is never
     * touched
     */
    async removeLeftoverOrderTask(exchange) {
        _.remove(this.unansweredOrders, order => order.timestamp < Date.now() - 120000);
        for (const activeOrder of await ExchangeApi.get(exchange).listActiveOrders()) {
            try {
                const order = await database.getRepository('order').get({
                    exchange_id : exchange,
                    order_number: activeOrder.orderId
                });
                if (order?.status === 2) {
                    await ExchangeApi.get(exchange).cancelOrder(order.symbol, order.order_number);
                }
                else if (!order) {
                    const unanswered = this.unansweredOrders.find(unansweredOrder => this._isSameOrder(exchange, unansweredOrder, activeOrder));
                    if (unanswered) {
                        await ExchangeApi.get(exchange).cancelOrder(unanswered.symbol, activeOrder.orderId);
                        _.pull(this.unansweredOrders, unanswered);
                        await database.getRepository('strategy').addAmountTraded(unanswered.strategy_id, (activeOrder.filled || 0) - unanswered.size);
                    }
                }
            }
            catch (e) {
                logError(this.logger, `removeLeftoverOrderTask: ${e.message}`);
            }
        }
    }

    _isSameOrder(exchange, order, activeOrder) {
        return order.exchange_id === exchange
               && order.symbol === activeOrder.symbol?.toUpperCase()
               && order.action === activeOrder.action?.toUpperCase()
               && order.price === Number(activeOrder.price)
               && order.size === Number(activeOrder.size)
               && Math.abs(activeOrder.timestamp - order.timestamp) < 30000;
    }

    registerTask() {
        return new Promise(resolve => {
            const configRepository = database.getRepository('config');
            async.eachSeries(_.keys(BotEngine.SUPPORTED_TRADING_PAIRS_BY_EXCHANGE), (exchange, callback) => {
                configRepository.getConfig(`${exchange}_exchange_api_key`)
                                .then(data => ExchangeApi.get(exchange).setApiKey(data.value))
                                .catch(_ => _)
                                .then(callback);
            }, resolve);
        }).then(() => {
            this._applyExchangeSymbols((exchange, symbol) => task.scheduleTask(`get_order_book_${exchange}_${symbol}`, this.fetchOrderBookTask.bind(this, exchange, symbol), 1000, true));
            task.scheduleTask('expire_orders', this.orderExpireTask.bind(this), 1000, true);
            task.scheduleTask('remove_leftover_order_fiatleak', this.removeLeftoverOrderTask.bind(this, 'fiatleak'), 5000, true);
            task.scheduleTask('remove_leftover_order_tangled', this.removeLeftoverOrderTask.bind(this, 'tangled'), 5000, true);

            const strategyRepository = database.getRepository('strategy');
            strategyRepository.list({'status': 1})
                              .then(strategies => {
                                  for (const strategy of strategies) {
                                      this.registerStrategyTask(strategy);
                                  }
                              })
                              .catch(e => console.error(e));
        });
    }

    stop() {
        try {
            this._applyExchangeSymbols((exchange, symbol) => task.removeTask(`get_order_book_${exchange}_${symbol}`));
            task.removeTask('expire_orders');
            for (const taskId of this.registeredTasks) {
                task.removeTask(taskId);
            }
        }
        catch (e) {
        }
        this.initialized = false;
    }
}


export default new BotEngine();

import {getActionFromOrderType, getOrderAmountAndMarginPrice, getOrderAmountAndPrice, getPriceTick, getRandomFloatInclusive} from './utils';
import {BotStrategy} from './bot-strategy';


export class BotStrategyConstant extends BotStrategy {

    constructor(strategy, symbol, orderTTL) {
        super(strategy, symbol, orderTTL, 'BotStrategyConstant');
        this.mutateOrder           = strategy.extra_config.mutate;
        this.extraMarginPercentage = strategy.extra_config.extra_margin_percentage || 0;
    }

    _getOrders(orderBook, pricePrecision) {
        let orderType   = this.strategy.order_type;
        let action      = getActionFromOrderType(orderType);
        const priceTick = getPriceTick(pricePrecision);

        // without a price of its own to compare with, an order that needs one
        // waits for the next turn
        const externalPrice    = parseFloat(this.getExternalPrice('fiatleak', this.strategy.symbol)?.toFixed(pricePrecision));
        const externalPriceMax = parseFloat((externalPrice + externalPrice * 10 / 100).toFixed(pricePrecision));
        const externalPriceMin = parseFloat((externalPrice - externalPrice * 10 / 100).toFixed(pricePrecision));
        if (!externalPrice && (!this.strategy.price_min || !this.strategy.price_max || this.mutateOrder || this.extraMarginPercentage)) {
            return [];
        }

        if (action === 'ab' || action === 'ba') {

            const isBidAsk          = action === 'ba';
            const orderBookAskPrice = orderBook.askPrices[0];
            const orderBookBidPrice = orderBook.bidPrices[0];

            if (orderBookAskPrice - orderBookBidPrice <= priceTick) { // cant self-trade in the spread
                return [];
            }

            const orderBookAskPriceDelta = orderBookAskPrice - priceTick;
            const orderBookBidPriceDelta = orderBookBidPrice + priceTick;
            const price1                 = getRandomFloatInclusive(orderBookBidPriceDelta, orderBookAskPriceDelta, pricePrecision);
            const price2                 = getRandomFloatInclusive(orderBookBidPriceDelta, orderBookAskPriceDelta, pricePrecision);
            const bidPrice               = Math.min(price1, price2);
            const askPrice               = Math.max(price1, price2);

            const order = getOrderAmountAndMarginPrice(askPrice, bidPrice, this._getAmount(), this.strategy.price_min || externalPriceMin, this.strategy.price_max || externalPriceMax, isBidAsk, pricePrecision, true);

            if (!order.price || order.price >= orderBookAskPrice || order.price <= orderBookBidPrice) {
                return [];
            }

            // the two meet each other: what is left of them closes at once
            const bidOrder = {
                ...order,
                action   : 'bid',
                order_ttl: 0
            };

            const askOrder = {
                ...order,
                action   : 'ask',
                order_ttl: 0
            };

            return isBidAsk ? [
                bidOrder,
                askOrder
            ] : [
                askOrder,
                bidOrder
            ];
        }
        else {
            let orderBookAskPrice = orderBook.askPrices[0];
            let orderBookBidPrice = orderBook.bidPrices[0];
            if (this.mutateOrder && (orderType === 'bid' || orderType === 'ask')) {
                if (Math.abs(externalPrice - orderBookBidPrice) > Math.abs(externalPrice - orderBookAskPrice)) {
                    orderType = 'ask';
                }
                else {
                    orderType = 'bid';
                }
                action = orderType;
            }

            if (this.extraMarginPercentage && (orderType === 'bid' || orderType === 'ask')) {
                if (orderType === 'bid') {
                    orderBookBidPrice = parseFloat((externalPrice + externalPrice * this.extraMarginPercentage / 100).toFixed(pricePrecision));
                    if (orderBookBidPrice >= orderBookAskPrice) {
                        orderBookBidPrice = orderBookAskPrice - priceTick;
                    }
                }
                else if (orderType === 'ask') {
                    orderBookAskPrice = parseFloat((externalPrice - externalPrice * this.extraMarginPercentage / 100).toFixed(pricePrecision));
                    if (orderBookAskPrice <= orderBookBidPrice) {
                        orderBookAskPrice = orderBookBidPrice + priceTick;
                    }
                }
            }

            const order = {
                action,
                ...(orderType === 'bid' || orderType === 'ask') ?
                   getOrderAmountAndMarginPrice(orderBookAskPrice, orderBookBidPrice,
                       this._getAmount(), this.strategy.price_min || externalPriceMin, this.strategy.price_max || externalPriceMax, orderType === 'bid', pricePrecision) :
                   getOrderAmountAndPrice(orderType === 'buy' ? orderBook.askPrices : orderBook.bidPrices,
                       orderType === 'buy' ? orderBook.askVolumes : orderBook.bidVolumes,
                       this._getAmount(), this.strategy.price_min || externalPriceMin, this.strategy.price_max || externalPriceMax, pricePrecision)
            };

            return !order.price ? [] : [order];
        }
    }
}

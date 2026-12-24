import {getActionFromOrderType, getOrderAmountAndMarginPrice, getOrderAmountAndPrice} from './utils';
import {BotStrategy} from './bot-strategy';


export class BotStrategyPriceChange extends BotStrategy {

    constructor(strategy, symbol, targetPriceChange, orderTTL) {
        super(strategy, symbol, orderTTL, 'BotStrategyPriceChange');
        this.lastPrice         = undefined;
        this.targetPriceChange = targetPriceChange;
    }

    _getOrders(orderBook, pricePrecision) {
        const orderType = this.strategy.order_type;
        const action    = getActionFromOrderType(orderType);
        const lastPrice = this.lastPrice;
        this.lastPrice  = action === 'bid' ? orderBook.askPrices[0] : orderBook.bidPrices[0];
        if (!lastPrice || !this.lastPrice) { // the first turn only takes the price the next one is compared with
            return [];
        }

        const change = ((this.lastPrice - lastPrice) / lastPrice) * 100;
        if (this.targetPriceChange > 0 && change < this.targetPriceChange || this.targetPriceChange < 0 && change > this.targetPriceChange) {
            return [];
        }

        const order = {
            action,
            ...(orderType === 'bid' || orderType === 'ask') ?
               getOrderAmountAndMarginPrice(orderBook.askPrices[0], orderBook.bidPrices[0],
                   this._getAmount(), this.strategy.price_min, this.strategy.price_max, orderType === 'bid', pricePrecision) :
               getOrderAmountAndPrice(orderType === 'buy' ? orderBook.askPrices : orderBook.bidPrices,
                   orderType === 'buy' ? orderBook.askVolumes : orderBook.bidVolumes,
                   this._getAmount(), this.strategy.price_min, this.strategy.price_max, pricePrecision)
        };

        return !order.price ? [] : [order];
    }
}

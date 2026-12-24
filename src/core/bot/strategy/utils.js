export const getOrderAmountAndPrice = (prices, volumes, amount, priceMin, priceMax, pricePrecision) => {
    let aggVolume = 0;
    let price;
    for (let i = 0; i < prices.length; i++) {
        const tmpPrice = prices[i];
        if (priceMin !== null && tmpPrice < priceMin || priceMax !== null && tmpPrice > priceMax) {
            break;
        }
        price = tmpPrice;
        aggVolume += volumes[i];
        if (aggVolume >= amount) {
            break;
        }
    }
    if (price === undefined) { // nothing in the book inside the price range
        return {
            price,
            size: amount
        };
    }
    return {
        price: parseFloat(price.toFixed(pricePrecision)),
        size : Math.min(aggVolume, amount)
    };
};


export const getSpreadOrderAmountAndPrice = (askPrice, bidPrice, spreadPercentageFrom, spreadPercentageTo, amount, priceMin, priceMax, isBid, pricePrecision, priceSource, externalPrice) => {
    let price;
    if (!priceSource || priceSource === 'orderbook') {
        if (!askPrice && !bidPrice) {
            return {
                price: undefined,
                size : amount
            };
        }

        if (!askPrice) {
            askPrice = bidPrice;
        }

        if (!bidPrice) {
            bidPrice = askPrice;
        }

        price = parseFloat(((askPrice + bidPrice) / 2).toFixed(pricePrecision));
    }
    else if (priceSource === 'fiatleak' && Number.isFinite(externalPrice)) {
        price = parseFloat(externalPrice.toFixed(pricePrecision));
    }
    else {
        return {
            price: undefined,
            size : amount
        };
    }

    const spreadPercentage = getRandomFloatInclusive(spreadPercentageFrom, spreadPercentageTo, 2) / 2;

    price = parseFloat((isBid ? (price - price * spreadPercentage / 100) : (price + price * spreadPercentage / 100)).toFixed(pricePrecision));

    if (Number.isFinite(priceMax) && price > priceMax || Number.isFinite(priceMin) && price < priceMin) {
        return {
            price: undefined,
            size : amount
        };
    }

    return {
        price,
        size: amount
    };
};

export const getPriceTick                 = (pricePrecision) => {
    return 1 / Math.pow(10, pricePrecision);
};
export const getOrderAmountAndMarginPrice = (askPrice, bidPrice, amount, priceMin, priceMax, isBid, pricePrecision, skipDelta) => {
    const delta = skipDelta === true ? 0 : getPriceTick(pricePrecision);
    let price   = parseFloat(isBid ? (bidPrice + delta).toFixed(pricePrecision) : (askPrice - delta).toFixed(pricePrecision));
    if (isBid) {
        if (price >= askPrice) {
            price = bidPrice;
        }
    }
    else {
        if (price <= bidPrice) {
            price = askPrice;
        }
    }

    if (Number.isFinite(priceMax) && price > priceMax || Number.isFinite(priceMin) && price < priceMin) {
        price = parseFloat(((bidPrice + askPrice) / 2).toFixed(pricePrecision));
        if(price <= priceMax && price >= priceMin && price < askPrice && price > bidPrice) {
            return {
                price,
                size: amount
            };
        }

        price = parseFloat(((priceMax + priceMin) / 2).toFixed(pricePrecision));
        if(price <= priceMax && price >= priceMin && price < askPrice && price > bidPrice) {
            return {
                price,
                size: amount
            };
        }

        if (isBid) {
            price = priceMin
        }
        else {
            price = priceMax
        }

        if(price < askPrice && price > bidPrice) {
            return {
                price,
                size: amount
            };
        }

        return {
            price: undefined,
            size: amount
        };
    }

    return {
        price,
        size: amount
    };
};

export const getActionFromOrderType = (orderType) => {
    switch (orderType) {
        case 'buy':
            return 'bid';
        case 'sell':
            return 'ask';
        default:
            return orderType;
    }
};

export const logError = (logger, error) => {
    if (error.response) {
        // The server responded with a status code outside the 2xx range
        logger.error('Error code:' + error.code);
        logger.error('Error status:' + error.response.status);
        logger.error('Error data:' + JSON.stringify(error.response?.data || ''));
    }
    else if (error.request) {
        // No response was received
        logger.error('Error code:' + error.code);
        logger.error('No response received');
    }
    logger.error(error);
};

export const getRandomFloatInclusive = (min, max, decimals = 9) => {
    const rand = Math.random() * (max - min + Number.EPSILON) + min;
    return parseFloat(rand.toFixed(decimals));
};


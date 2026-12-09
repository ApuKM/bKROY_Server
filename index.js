require("dotenv").config();
const express = require("express");
const cors = require("cors");
const { MongoClient, ServerApiVersion, ObjectId } = require("mongodb");

const app = express();
const port = process.env.PORT || 5000;

app.use(cors());
app.use(express.json());

const uri = process.env.MONGODB_URI;
if (!uri) {
  throw new Error(
    "Please define the MONGODB_URI environment variable inside .env",
  );
}

const client = new MongoClient(uri, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  },
});

async function startServer() {
  try {
    await client.connect();
    const db = client.db(process.env.DB_NAME);

    const productsCollection = db.collection("products");
    const ordersCollection = db.collection("orders");
    const paymentsCollection = db.collection("payments");
    const wishListCollection = db.collection("wishlist");
    const sessionCollection = db.collection("session");
    const usersCollection = db.collection("user");
    const withdrawalsCollection = db.collection("withdrawals");

    // Token related
    const verifyToken = async (req, res, next) => {
      // console.log("Headers", req.headers);
      const authHeader = req.headers?.authorization;
      if (!authHeader) {
        return res.status(401).send({ message: "Unauthorized" });
      }
      const token = authHeader.split(" ")[1];
      if (!token) {
        return res.status(401).send({ message: "Unauthorized" });
      }

      const session = await sessionCollection.findOne({ token: token });
      // console.log("session", session);
      if (!session) {
        return res.status(401).send({ message: "Unauthorized" });
      }

      const userId = session.userId;
      const user = await usersCollection.findOne({ _id: userId });
      // console.log("user of the session", user);
      if (!user) {
        return res.status(401).send({ message: "Unauthorized" });
      }

      req.user = user;
      next();
    };

    const verifyBuyer = async (req, res, next) => {
      if (req.user?.role !== "buyer") {
        return res.status(403).send({ message: "Forbidden" });
      }
      next();
    };
    const verifySeller = async (req, res, next) => {
      if (req.user?.role !== "seller") {
        return res.status(403).send({ message: "Forbidden" });
      }
      next();
    };
    const verifyAdmin = async (req, res, next) => {
      if (req.user?.role !== "admin") {
        return res.status(403).send({ message: "Forbidden" });
      }
      next();
    };

    //Categories api
    app.get("/api/categories", async (req, res) => {
      try {
        const categories = await productsCollection
          .aggregate([
            // Optional: Only fetch categories that have at least one available product
            { $match: { status: "available" } },
            { $group: { _id: "$category", count: { $sum: 1 } } },
            { $sort: { count: -1, _id: 1 } }, // Sort by most popular category first, Alphabetically
            { $project: { _id: 0, name: "$_id", count: 1 } },
          ])
          .toArray();

        res.send(categories);
      } catch (err) {
        console.error("Error fetching categories:", err);
        res.status(500).send({ error: "Failed to fetch categories" });
      }
    });

    app.get("/api/products/category/:category", async (req, res) => {
      try {
        // 1. Extract the category name from the URL path
        const categoryName = req.params.category;

        // 2. Extract optional filters from the query string
        const { page, perPage, sort } = req.query;

        // 3. Build the query - match category AND ensure it's available
        const query = {
          category: categoryName,
          status: "available", // Good practice: hide sold/pending items from public view
        };

        // 4. Setup Sorting
        const sortMap = {
          latest: { createdAt: -1 },
          price_asc: { price: 1 },
          price_desc: { price: -1 },
        };
        const sortOrder = sortMap[sort] || sortMap.latest;

        // 5. Setup Pagination
        const currentPage = Math.max(1, parseInt(page) || 1);
        const limit = Math.max(1, parseInt(perPage) || 12);
        const skip = (currentPage - 1) * limit;

        // 6. Run database queries in parallel
        const [total, products] = await Promise.all([
          productsCollection.countDocuments(query),
          productsCollection
            .find(query)
            .sort(sortOrder)
            .skip(skip)
            .limit(limit)
            .toArray(),
        ]);

        // 7. Send structured response
        res.send({
          category: categoryName,
          total,
          totalPages: Math.ceil(total / limit),
          currentPage,
          products,
        });
      } catch (err) {
        console.error(
          `Error fetching products for category ${req.params.categoryName}:`,
          err,
        );
        res.status(500).send({ error: "Failed to fetch category products" });
      }
    });

    // Products apis
    app.get("/api/products", async (req, res) => {
      try {
        const { category, searchQuery, sort, page, perPage } = req.query;
        let query = {};
        if (category && category !== "All") {
          query.category = category;
        }
        if (searchQuery) {
          query.title = { $regex: searchQuery, $options: "i" };
        }
        const sortMap = {
          latest: { createdAt: -1 },
          price_asc: { price: 1 },
          price_desc: { price: -1 },
        };
        const sortOrder = sortMap[sort] || sortMap.latest;

        const currentPage = Math.max(1, parseInt(page) || 1);
        const limit = Math.max(1, parseInt(perPage) || 12);
        const skip = (currentPage - 1) * limit;

        // Run both queries in parallel for better performance
        const [total, products] = await Promise.all([
          productsCollection.countDocuments(query),
          productsCollection
            .find(query)
            .skip(skip)
            .limit(limit)
            .sort(sortOrder)
            .toArray(),
        ]);

        res.send({ total, products });
      } catch (err) {
        console.error("Error fetching products:", err);
        res.status(500).send({ error: "Failed to fetch products" });
      }
    });

    app.get("/api/products/featured", async (req, res) => {
      try {
        const query = { status: "available" };

        const result = await productsCollection
          .find(query)
          // Sort by isFeatured (Descending: true comes before false/null)
          // Then sort by createdAt (Descending: newest comes first)
          .sort({ isFeatured: -1, createdAt: -1 })
          .limit(6)
          .toArray();

        res.send(result);
      } catch (err) {
        console.error(err);
        res.status(500).send({ error: "Failed to fetch featured products" });
      }
    });

    app.get("/api/products/:id", async (req, res) => {
      const { id } = req.params;
      const query = {
        _id: new ObjectId(id),
      };
      const result = await productsCollection.findOne(query);
      res.send(result);
    });

    app.patch(
      "/api/products/:id",
      verifyToken,
      verifySeller,
      async (req, res) => {
        try {
          const { id } = req.params;
          const updatedProduct = req.body;
          // console.log(updatedProduct)
          const filter = { _id: new ObjectId(id) };

          const updatedDoc = {
            $set: {
              ...updatedProduct,
              updatedAt: new Date(),
            },
          };

          const result = await productsCollection.updateOne(filter, updatedDoc);
          res.send(result);
        } catch (error) {
          console.error("Failed to update product:", error);
          res.status(500).send({ error: "Internal Server Error" });
        }
      },
    );
    app.delete(
      "/api/products/:id",
      verifyToken,
      verifySeller,
      async (req, res) => {
        try {
          const { id } = req.params;
          const result = await productsCollection.deleteOne({
            _id: new ObjectId(id),
          });
          res.send(result);
        } catch (error) {
          console.error("Failed to delete product:", error);
          res.status(500).send({ error: "Internal Server Error" });
        }
      },
    );

    app.get(
      "/api/products/seller/:sellerId",
      verifyToken,
      verifySeller,
      async (req, res) => {
        const { sellerId } = req.params;

        const result = await productsCollection
          .find({ "sellerInfo.userId": sellerId })
          .toArray();

        res.send(result);
      },
    );

    app.post("/api/products", verifyToken, verifySeller, async (req, res) => {
      try {
        const product = req.body;
        const newProduct = {
          ...product,
          createdAt: new Date(),
        };
        const result = await productsCollection.insertOne(newProduct);
        res.send(result);
      } catch (err) {
        console.error("Error inserting product:", err);
        res.status(500).send({ error: "Failed to create product" });
      }
    });

    //Buyer apis****
    //WishList apis
    app.post("/api/wish-list", verifyToken, verifyBuyer, async (req, res) => {
      try {
        const wish = req.body;
        const wishWithDate = {
          ...wish,
          createdAt: new Date(),
        };
        const result = await wishListCollection.insertOne(wishWithDate);
        res.send(result);
      } catch (err) {
        console.error("Error inserting product:", err);
        res.status(500).send({ error: "Failed to create product" });
      }
    });

    app.get(
      "/api/wish-list/:buyerId",
      verifyToken,
      verifyBuyer,
      async (req, res) => {
        const { buyerId } = req.params;
        console.log(buyerId);
        const result = await wishListCollection
          .find({ userId: buyerId })
          .toArray();
        res.send(result);
      },
    );

    app.delete(
      "/api/wish-list/:productId/:buyerId",
      verifyToken,
      verifyBuyer,
      async (req, res) => {
        try {
          const { productId, buyerId } = req.params;

          const result = await wishListCollection.deleteOne({
            $or: [
              { _id: productId, userId: buyerId },
              { productId: productId, userId: buyerId },
            ],
          });

          if (result.deletedCount === 0) {
            return res.status(404).send({ message: "Wishlist item not found" });
          }

          res.send({ message: "Successfully removed from wishlist", result });
        } catch (err) {
          console.error("Error removing wishlist item:", err);
          res
            .status(500)
            .send({ error: "Failed to remove product from wishlist" });
        }
      },
    );

    // Order apis
    //Buyer
    app.post("/api/orders", verifyToken, verifyBuyer, async (req, res) => {
      try {
        const orderInfo = req.body;
        const orderInfoWithDate = {
          ...orderInfo,
          createdAt: new Date(),
        };
        const result = await ordersCollection.insertOne(orderInfoWithDate);
        res.send(result);
      } catch (err) {
        console.error("Error making order:", err);
        res.status(500).send({ error: "Failed to create order" });
      }
    });

    app.get(
      "/api/orders/buyer/:buyerId",
      verifyToken,
      verifyBuyer,
      async (req, res) => {
        const { buyerId } = req.params;

        const result = await ordersCollection
          .find({ "buyerInfo.userId": buyerId })
          .toArray();
        res.send(result);
      },
    );

    app.delete(
      "/api/orders/:id",
      verifyToken,
      verifyBuyer,
      async (req, res) => {
        try {
          const { id } = req.params;
          // console.log(id)
          const result = await ordersCollection.deleteOne({
            _id: new ObjectId(id),
          });
          res.send(result);
        } catch (error) {
          console.error("Failed to delete order:", error);
          res.status(500).send({ error: "Internal Server Error" });
        }
      },
    );
    //Seller
    app.get(
      "/api/orders/seller",
      verifyToken,
      verifySeller,
      async (req, res) => {
        try {
          const sellerId = req.user._id.toString();
          // Sort by newest first
          const result = await ordersCollection
            .find({ "sellerInfo.userId": sellerId })
            .sort({ createdAt: -1 })
            .toArray();

          res.send(result);
        } catch (err) {
          console.error("Error fetching seller orders:", err);
          res.status(500).send({ error: "Failed to fetch orders" });
        }
      },
    );
    app.patch(
      "/api/orders/:orderId/status",
      verifyToken,
      verifySeller,
      async (req, res) => {
        try {
          const { orderId } = req.params;
          const { status } = req.body;
          const sellerId = req.user._id.toString();

          // Ensure the order belongs to this exact seller before updating
          const result = await ordersCollection.updateOne(
            { _id: new ObjectId(orderId), "sellerInfo.userId": sellerId },
            {
              $set: {
                orderStatus: status,
                updatedAt: new Date(),
              },
            },
          );

          if (result.matchedCount === 0) {
            return res
              .status(404)
              .send({ message: "Order not found or unauthorized" });
          }

          res.send({ message: "Order status updated successfully", result });
        } catch (err) {
          console.error("Error updating order status:", err);
          res.status(500).send({ error: "Failed to update order status" });
        }
      },
    );

    //Profile apis
    //Buyer
    app.get(
      "/api/buyer/profile",
      verifyToken,
      verifyBuyer,
      async (req, res) => {
        try {
          const userId = req.user._id;
          // console.log("usedId from profile", userId)
          const userProfile = await usersCollection.findOne(
            { _id: userId },
            {
              // Projection ensures we only send safe data to the frontend
              projection: {
                name: 1,
                email: 1,
                image: 1,
                phone: 1,
                location: 1,
                role: 1,
                createdAt: 1,
                emailVerified: 1,
              },
            },
          );

          if (!userProfile) {
            return res.status(404).send({ message: "Profile not found" });
          }

          res.send(userProfile);
        } catch (err) {
          console.error("Error fetching profile:", err);
          res.status(500).send({ error: "Failed to fetch profile data" });
        }
      },
    );
    //Seller
    app.get(
      "/api/seller/profile",
      verifyToken,
      verifySeller,
      async (req, res) => {
        try {
          const userId = req.user._id;
          // console.log("usedId from profile", userId);
          const userProfile = await usersCollection.findOne(
            { _id: userId },
            {
              // Projection ensures we only send safe data to the frontend
              projection: {
                name: 1,
                email: 1,
                image: 1,
                phone: 1,
                location: 1,
                role: 1,
                createdAt: 1,
                emailVerified: 1,
              },
            },
          );

          if (!userProfile) {
            return res.status(404).send({ message: "Profile not found" });
          }

          res.send(userProfile);
        } catch (err) {
          console.error("Error fetching profile:", err);
          res.status(500).send({ error: "Failed to fetch profile data" });
        }
      },
    );

    //Edit profile
    app.put(
      "/api/buyer/profile",
      verifyToken,
      verifyBuyer,
      async (req, res) => {
        try {
          const userId = req.user._id;
          // Extract only the fields we allow the user to update (ignoring email/role)
          const { name, phone, location, image } = req.body;

          const updateDoc = {
            $set: {
              ...(name && { name }),
              ...(phone !== undefined && { phone }),
              ...(location !== undefined && { location }),
              ...(image !== undefined && { image }),
              updatedAt: new Date(),
            },
          };

          const result = await usersCollection.updateOne(
            { _id: userId },
            updateDoc,
          );

          res.send({ message: "Profile updated successfully", result });
        } catch (err) {
          console.error("Error updating profile:", err);
          res.status(500).send({ error: "Failed to update profile" });
        }
      },
    );
    app.put(
      "/api/seller/profile",
      verifyToken,
      verifySeller,
      async (req, res) => {
        try {
          const userId = req.user._id;
          // Extract only the fields we allow the user to update (ignoring email/role)
          const { name, phone, location, image } = req.body;

          const updateDoc = {
            $set: {
              ...(name && { name }),
              ...(phone !== undefined && { phone }),
              ...(location !== undefined && { location }),
              ...(image !== undefined && { image }),
              updatedAt: new Date(),
            },
          };

          const result = await usersCollection.updateOne(
            { _id: userId },
            updateDoc,
          );

          res.send({ message: "Profile updated successfully", result });
        } catch (err) {
          console.error("Error updating profile:", err);
          res.status(500).send({ error: "Failed to update profile" });
        }
      },
    );

    //Payments apis
    app.post(
      "/api/transactions",
      verifyToken,
      verifyBuyer,
      async (req, res) => {
        const transactionInfo = req.body;
        // console.log(transactionInfo)
        try {
          const result = await paymentsCollection.insertOne(transactionInfo);
          res.send(result);
        } catch (err) {
          console.error("Error inserting paymentInfo:", err);
          res.status(500).send({ error: "Failed to create payment" });
        }
      },
    );
    app.get("/api/transactions", verifyToken, verifyBuyer, async (req, res) => {
      const { buyerId } = req.query;
      try {
        const result = await paymentsCollection.find({ buyerId }).toArray();
        console.log("result:", result);
        res.send(result);
      } catch (err) {
        console.error("Error getting paymentInfo:", err);
        res.status(500).send({ error: "Failed to get payments" });
      }
    });

    //Buyer stats
    app.get(
      "/api/buyer-stats/:buyerId",
      verifyToken,
      verifyBuyer,
      async (req, res) => {
        try {
          const { buyerId } = req.params;

          // Calculate the date exactly 30 days ago from right now
          const thirtyDaysAgo = new Date();
          thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

          // Run all queries concurrently for maximum speed
          const [totalOrders, totalWishlist, recentPurchases, spentResult] =
            await Promise.all([
              // 1. Total Orders
              ordersCollection.countDocuments({ "buyerInfo.userId": buyerId }),

              // 2. Total Wishlist Items
              wishListCollection.countDocuments({ userId: buyerId }),

              // 3. Recent Purchases (Orders placed in the last 30 days)
              // Adjust the date field based on your schema (e.g., createdAt or paymentDate)
              paymentsCollection.countDocuments({
                buyerId: buyerId,
                paymentDate: { $gte: thirtyDaysAgo.toISOString() }, // Using ISO string or Date object depending on how you saved it
              }),

              // 4. Total Money Spent (Aggregation Pipeline)
              paymentsCollection
                .aggregate([
                  { $match: { buyerId: buyerId, paymentStatus: "Paid" } },
                  {
                    $group: {
                      _id: null,
                      totalAmount: { $sum: "$paymentAmount" },
                    },
                  },
                ])
                .toArray(),
            ]);

          const totalSpent =
            spentResult.length > 0 ? spentResult[0].totalAmount : 0;

          res.send({
            totalOrders,
            totalWishlist,
            recentPurchases,
            totalSpent,
          });
        } catch (err) {
          console.error("Error fetching buyer stats:", err);
          res
            .status(500)
            .send({ error: "Failed to fetch dashboard statistics" });
        }
      },
    );

    //Seller withdrawals****
    // GET: Fetch Withdrawal History
    app.get(
      "/api/seller/wallet/withdrawals",
      verifyToken,
      verifySeller,
      async (req, res) => {
        try {
          const sellerId = req.user._id.toString();
          const history = await withdrawalsCollection
            .find({ sellerId })
            .sort({ createdAt: -1 })
            .toArray();

          res.send(history);
        } catch (err) {
          res.status(500).send({ error: "Failed to fetch withdrawal history" });
        }
      },
    );

    // GET: Calculate Seller Wallet Statistics
    app.get(
      "/api/seller/wallet/stats",
      verifyToken,
      verifySeller,
      async (req, res) => {
        try {
          const sellerId = req.user._id.toString();

          const COMMISSION_RATE = 0.1; // 10% to the platform
          const SELLER_SHARE = 0.9; // 90% to the seller

          // 1. Calculate Total Earned from Paid Payments
          const earnedResult = await paymentsCollection
            .aggregate([
              {
                $match: {
                  sellerId: sellerId,
                  paymentStatus: "Paid",
                },
              },
              {
                $group: {
                  _id: null,
                  grossSales: {
                    $sum: "$paymentAmount",
                  },
                  netEarned: {
                    $sum: {
                      $multiply: ["$paymentAmount", SELLER_SHARE],
                    },
                  },
                  platformFees: {
                    $sum: {
                      $multiply: ["$paymentAmount", COMMISSION_RATE],
                    },
                  },
                },
              },
              {
                $project: {
                  _id: 0,
                  grossSales: { $round: ["$grossSales", 2] },
                  netEarned: { $round: ["$netEarned", 2] },
                  platformFees: { $round: ["$platformFees", 2] },
                },
              },
            ])
            .toArray();

          const salesStats =
            earnedResult.length > 0
              ? earnedResult[0]
              : { grossSales: 0, netEarned: 0, platformFees: 0 };

          // 2. Calculate Withdrawals (Pending & Completed)
          const withdrawals = await withdrawalsCollection
            .find({ sellerId })
            .toArray();

          let pendingWithdrawals = 0;
          let completedWithdrawals = 0;

          withdrawals.forEach((withdrawal) => {
            if (withdrawal.status === "Pending") {
              pendingWithdrawals += Number(withdrawal.amount || 0);
            }

            if (withdrawal.status === "Completed") {
              completedWithdrawals += Number(withdrawal.amount || 0);
            }
          });

          // 3. Calculate Available Balance safely rounded to 2 decimal places
          const availableBalance = Number(
            (
              salesStats.netEarned -
              completedWithdrawals -
              pendingWithdrawals
            ).toFixed(2),
          );

          res.send({
            grossSales: salesStats.grossSales,
            platformFees: salesStats.platformFees,
            totalEarned: salesStats.netEarned,
            availableBalance,
            pendingWithdrawals,
            completedWithdrawals,
          });
        } catch (err) {
          console.error("Error fetching wallet stats:", err);
          res.status(500).send({
            error: "Failed to fetch wallet stats",
          });
        }
      },
    );

    // POST: Request a Payout
    app.post(
      "/api/seller/wallet/withdraw",
      verifyToken,
      verifySeller,
      async (req, res) => {
        try {
          const sellerId = req.user._id.toString();
          const { amount, method, accountDetails } = req.body;

          const withdrawalRequest = {
            sellerId,
            amount: Number(amount),
            method,
            accountDetails,
            status: "Pending",
            createdAt: new Date(),
          };

          const result =
            await withdrawalsCollection.insertOne(withdrawalRequest);
          res.send({ message: "Withdrawal requested successfully", result });
        } catch (err) {
          res.status(500).send({ error: "Failed to request withdrawal" });
        }
      },
    );

    //Admin apis***

    // GET: Global Platform Revenue Stats
    app.get("/api/admin/stats", verifyToken, verifyAdmin, async (req, res) => {
      try {
        const COMMISSION_RATE = 0.1;
        const SELLER_SHARE = 0.9;

        const statsResult = await paymentsCollection
          .aggregate([
            { $match: { paymentStatus: "Paid" } },
            {
              $group: {
                _id: null,
                totalGrossVolume: { $sum: "$paymentAmount" },
                platformRevenue: {
                  $sum: {
                    $multiply: ["$paymentAmount", COMMISSION_RATE],
                  },
                },
                totalSellerLiabilities: {
                  $sum: {
                    $multiply: ["$paymentAmount", SELLER_SHARE],
                  },
                },
              },
            },
            {
              $project: {
                _id: 0,
                totalGrossVolume: { $round: ["$totalGrossVolume", 2] },
                platformRevenue: { $round: ["$platformRevenue", 2] },
                totalSellerLiabilities: {
                  $round: ["$totalSellerLiabilities", 2],
                },
              },
            },
          ])
          .toArray();

        const stats =
          statsResult.length > 0
            ? statsResult[0]
            : {
                totalGrossVolume: 0,
                platformRevenue: 0,
                totalSellerLiabilities: 0,
              };

        res.send(stats);
      } catch (err) {
        console.error("Error fetching admin stats:", err);
        res.status(500).send({ error: "Failed to fetch platform stats" });
      }
    });

    // 2. GET: Fetch All Seller Withdrawal Requests
    app.get(
      "/api/admin/withdrawals",
      verifyToken,
      verifyAdmin,
      async (req, res) => {
        try {
          // Sort by Pending first, then by date descending
          const requests = await withdrawalsCollection
            .aggregate([
              {
                $addFields: {
                  sortPriority: {
                    $cond: {
                      if: { $eq: ["$status", "Pending"] },
                      then: 1,
                      else: 2,
                    },
                  },
                },
              },
              { $sort: { sortPriority: 1, createdAt: -1 } },
              { $project: { sortPriority: 0 } }, // Remove the temporary sort field
            ])
            .toArray();

          res.send(requests);
        } catch (err) {
          console.error("Error fetching withdrawals:", err);
          res
            .status(500)
            .send({ error: "Failed to fetch withdrawal requests" });
        }
      },
    );

    // 3. PATCH: Approve or Reject a Withdrawal
    app.patch(
      "/api/admin/withdrawals/:id",
      verifyToken,
      verifyAdmin,
      async (req, res) => {
        try {
          const { id } = req.params;
          const { status } = req.body; // Should be "Completed" or "Rejected"

          if (!["Completed", "Rejected"].includes(status)) {
            return res.status(400).send({ message: "Invalid status update" });
          }

          const result = await withdrawalsCollection.updateOne(
            { _id: new ObjectId(id) },
            {
              $set: {
                status,
                processedAt: new Date(),
                processedBy: req.user.email, // Optional: track which admin approved it
              },
            },
          );

          if (result.matchedCount === 0) {
            return res
              .status(404)
              .send({ message: "Withdrawal request not found" });
          }

          res.send({ message: `Withdrawal marked as ${status}`, result });
        } catch (err) {
          console.error("Error updating withdrawal:", err);
          res.status(500).send({ error: "Failed to process withdrawal" });
        }
      },
    );

    // GET: 6-Month Revenue Chart Data
    app.get(
      "/api/admin/revenue-chart",
      verifyToken,
      verifyAdmin,
      async (req, res) => {
        try {
          const COMMISSION_RATE = 0.1;

          // 1. Anchor to the 1st of the month BEFORE shifting months to prevent 31st-day rollovers
          const startDate = new Date();
          startDate.setDate(1);
          startDate.setHours(0, 0, 0, 0);
          startDate.setMonth(startDate.getMonth() - 5); // Current month + 5 previous = 6 total

          // 2. MongoDB Aggregation Pipeline
          const dbResults = await paymentsCollection
            .aggregate([
              { $match: { paymentStatus: "Paid" } },
              {
                // Convert ISO string paymentDate (or createdAt fallback) to a real BSON Date
                $addFields: {
                  parsedDate: {
                    $toDate: { $ifNull: ["$paymentDate", "$createdAt"] },
                  },
                },
              },
              {
                $match: {
                  parsedDate: { $gte: startDate },
                },
              },
              {
                $group: {
                  _id: {
                    year: { $year: "$parsedDate" },
                    month: { $month: "$parsedDate" },
                  },
                  revenue: {
                    $sum: {
                      $multiply: ["$paymentAmount", COMMISSION_RATE],
                    },
                  },
                },
              },
              {
                $project: {
                  _id: 1,
                  revenue: { $round: ["$revenue", 2] },
                },
              },
              { $sort: { "_id.year": 1, "_id.month": 1 } },
            ])
            .toArray();

          // 3. Build a guaranteed 6-month array (filling 0 for missing months)
          const chartData = [];
          for (let i = 5; i >= 0; i--) {
            const d = new Date();
            d.setDate(1);
            d.setMonth(d.getMonth() - i);

            const year = d.getFullYear();
            const monthNum = d.getMonth() + 1;
            const monthName = d.toLocaleDateString("en-US", { month: "short" });

            const match = dbResults.find(
              (dbItem) =>
                dbItem._id.year === year && dbItem._id.month === monthNum,
            );

            chartData.push({
              name: monthName,
              revenue: match ? match.revenue : 0,
            });
          }

          res.send(chartData);
        } catch (err) {
          console.error("Error fetching chart data:", err);
          res.status(500).send({ error: "Failed to fetch chart data" });
        }
      },
    );

    //Manage users
    // 1. GET: Fetch all users (Buyers, Sellers, Admins)
    app.get("/api/admin/users", verifyToken, verifyAdmin, async (req, res) => {
      try {
        // Optionally remove sensitive fields like passwords before sending to the client
        const users = await usersCollection
          .find({}, { projection: { password: 0 } })
          .sort({ createdAt: -1 })
          .toArray();

        res.send(users);
      } catch (err) {
        res.status(500).send({ error: "Failed to fetch users" });
      }
    });

    // 2. PATCH: Update user status (Suspend, Ban, Active)
    app.patch(
      "/api/admin/users/:id/status",
      verifyToken,
      verifyAdmin,
      async (req, res) => {
        try {
          const { id } = req.params;
          const { status } = req.body; // e.g., "active", "suspended", "banned"

          // Security check: Prevent admins from banning themselves
          if (id === req.user._id.toString()) {
            return res
              .status(403)
              .send({ message: "You cannot change your own status" });
          }

          const result = await usersCollection.updateOne(
            { _id: new ObjectId(id) },
            { $set: { status, updatedAt: new Date() } },
          );

          if (result.matchedCount === 0) {
            return res.status(404).send({ message: "User not found" });
          }

          res.send({ message: `User marked as ${status}` });
        } catch (err) {
          res.status(500).send({ error: "Failed to update user status" });
        }
      },
    );

    // GET: Admin Overview (Statuses & 6-Month Chart)
    app.get(
      "/api/admin/overview",
      verifyToken,
      verifyAdmin,
      async (req, res) => {
        try {
          // 1. Calculate the exact start date (6 months ago, 1st day of the month)
          const startDate = new Date();
          startDate.setMonth(startDate.getMonth() - 5);
          startDate.setDate(1);
          startDate.setHours(0, 0, 0, 0);

          // 2. Perform a multi-faceted aggregation
          const [dbResult] = await ordersCollection
            .aggregate([
              {
                $facet: {
                  // Facet 1: Count ALL orders by their current orderStatus
                  statusCounts: [
                    { $group: { _id: "$orderStatus", count: { $sum: 1 } } },
                  ],
                  // Facet 2: Count orders in the last 6 months grouped by month
                  chartData: [
                    { $match: { createdAt: { $gte: startDate } } },
                    {
                      $group: {
                        _id: {
                          year: { $year: "$createdAt" },
                          month: { $month: "$createdAt" },
                        },
                        orders: { $sum: 1 },
                      },
                    },
                    { $sort: { "_id.year": 1, "_id.month": 1 } },
                  ],
                },
              },
            ])
            .toArray();

          // console.log("dbResult facet", dbResult);

          // 3. Format Status Counts (Initialize with 0s)
          const formattedStatuses = {
            pending: 0,
            processing: 0,
            shipped: 0,
            delivered: 0,
            cancelled: 0,
          };

          dbResult.statusCounts.forEach((status) => {
            // Ensure we match the lowercase string from your DB (e.g., 'delivered')
            const key = status._id ? status._id.toLowerCase() : "pending";
            if (formattedStatuses[key] !== undefined) {
              formattedStatuses[key] = status.count;
            }
          });

          // 4. Format Chart Data (Ensure all 6 months exist, fill 0 if missing)
          const formattedChart = [];
          for (let i = 5; i >= 0; i--) {
            const d = new Date();
            d.setMonth(d.getMonth() - i);
            const year = d.getFullYear();
            const monthNum = d.getMonth() + 1; // JS is 0-indexed, Mongo is 1-indexed
            const monthName = d.toLocaleDateString("en-US", { month: "short" }); // e.g., "Nov"

            const match = dbResult.chartData.find(
              (m) => m._id.year === year && m._id.month === monthNum,
            );

            formattedChart.push({
              name: monthName,
              orders: match ? match.orders : 0,
            });
          }

          res.send({
            statuses: formattedStatuses,
            chartData: formattedChart,
          });
        } catch (err) {
          console.error("Error fetching admin overview:", err);
          res.status(500).send({ error: "Failed to fetch admin overview" });
        }
      },
    );

    //Products management
    // 1. GET: Fetch all products for the Admin Table
    app.get(
      "/api/admin/products",
      verifyToken,
      verifyAdmin,
      async (req, res) => {
        try {
          const products = await productsCollection
            .aggregate([
              // Optional: Lookup seller info if you only store sellerId in the product
              {
                $lookup: {
                  from: "usersCollection",
                  let: { sellerId: { $toObjectId: "$sellerInfo.userId" } },
                  pipeline: [
                    { $match: { $expr: { $eq: ["$_id", "$$sellerId"] } } },
                  ],
                  as: "sellerDetails",
                },
              },
              {
                $unwind: {
                  path: "$sellerDetails",
                  preserveNullAndEmptyArrays: true,
                },
              },
              // Sort by sold quantity to see the top performers first
              { $sort: { soldQuantity: -1, createdAt: -1 } },
            ])
            .toArray();

          res.send(products);
        } catch (err) {
          res.status(500).send({ error: "Failed to fetch products" });
        }
      },
    );
    // 2. PATCH: Toggle a product's manual 'isFeatured' status
    app.patch(
      "/api/admin/products/:id/feature",
      verifyToken,
      verifyAdmin,
      async (req, res) => {
        try {
          const { id } = req.params;
          const { isFeatured } = req.body;

          const result = await productsCollection.updateOne(
            { _id: new ObjectId(id) },
            { $set: { isFeatured } },
          );

          res.send({
            message: `Product featured status updated to ${isFeatured}`,
          });
        } catch (err) {
          res.status(500).send({ error: "Failed to feature product" });
        }
      },
    );
    // 3. DELETE: Remove a product (Moderation)
    app.delete(
      "/api/admin/products/:id",
      verifyToken,
      verifyAdmin,
      async (req, res) => {
        try {
          const { id } = req.params;
          const result = await productsCollection.deleteOne({
            _id: new ObjectId(id),
          });
          res.send({ message: "Product deleted successfully" });
        } catch (err) {
          res.status(500).send({ error: "Failed to delete product" });
        }
      },
    );

    //Error Handling
    const errorHandler = (err, req, res, next) => {
      const statusCode = err.statusCode || 500;

      res.status(statusCode).json({
        success: false,
        message: err.message || "Internal Server Error",
      });
    };

    app.use(errorHandler);

    // await client.db("admin").command({ ping: 1 });
    console.log("🍃 Successfully connected to MongoDB!");

    // Start listening only after DB connection is ready
    app.listen(port, () => {
      console.log(`🚀 Server is running on port ${port}`);
    });
  } catch (error) {
    console.error("❌ Database connection failed:", error);
    // process.exit(1);
  }
}

startServer();

app.get("/", (req, res) => {
  res.send("Hello World!");
});

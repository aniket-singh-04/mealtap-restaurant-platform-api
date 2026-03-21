import { registerService, loginService, generateToken, authMeService, logoutService, createUserService } from "../services/auth.service";
import { asyncHandler } from "../utils/asyncHandler";
import { response, Response } from "express";

/* =====================
   REGISTER
===================== */

export const register = asyncHandler(async (req, res: Response) => {

  const result = await registerService(req.body);

  res.status(201).json({
    success: true,
    message: "Registration successful",
    data: result,
  });
});

/* =====================
   LOGIN
===================== */

export const login = asyncHandler(async (req, res: Response) => {
  const { email, password, phone } = req.body;


  const { user, sessionId } = await loginService(email, password, phone);

  // Generate JWT with session tracking
  const token = generateToken({
    userId: user._id.toString(),
    sessionId: sessionId.toString(),
  });

  res.cookie("sid", token, {
    httpOnly: true,
    // secure: process.env.NODE_ENV === "production", // only secure in prod
    // sameSite: process.env.NODE_ENV === "production" ? "none" : "lax", // 'lax' works for localhost
    secure: true,
    sameSite: 'none',
    maxAge: 7 * 24 * 60 * 60 * 60 * 1000, // 7 days
    signed: true,
  });

  res.status(200).json({
    success: true,
    message: "Login successful",
    data: {
      id: user._id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      role: user.role,
      restroId: user?.restroId
    },
  });
});



/* =====================
   AUTH-ME
===================== */

export const authMe = asyncHandler(async (req, res: Response) => {
  const token = req.signedCookies?.sid;

  if (!token) {
    return res.status(401).json({ success: false });
  }

  try {
    const user = await authMeService(token);

    return res.status(200).json({
      success: true,
      user,
    });

  } catch (error) {

    res.clearCookie("sid", {
      httpOnly: true,
      signed: true,
      sameSite: "none",
      secure: true,
    });

    return res.status(401).json({
      success: false,
      message: "Unauthorized",
    });
  }
});

// logout 
export const logout = asyncHandler(async (req, res: Response) => {
  const token = req.signedCookies?.sid;
  if (!token) {
    return res.status(401).json({ success: false, message: "No session found" });
  }

  try {
    await logoutService(token); 

    res.clearCookie("sid", {
      httpOnly: true,
      signed: true,
      sameSite: "none",
      // secure: process.env.NODE_ENV === "production",
      secure: true,
    });

    return res.status(200).json({
      success: true,
      message: "Logged out successfully",
    });
  } catch (error) {
    console.error("Logout error:", error);
    return res.status(500).json({
      success: false,
      message: "Logout failed",
    });
  }
});



// Create user 
export const CreateNewUser = asyncHandler(async(req, res: Response) => {
  const result = await createUserService(req, req.body);
   res.status(201).json({
    success: true,
    message: "Registration successful",
    data: result,
  });
})
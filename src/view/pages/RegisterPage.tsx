import { Box, Container, Link, Typography } from "@mui/material";
import { useState } from "react";
import { Link as RouterLink, useNavigate } from "react-router";
import { useAccount } from "../../nonview/core/AccountContext";
import RegistrationForm, {
  type RegistrationFormData,
} from "../moles/RegistrationForm";

function RegisterPage() {
  const navigate = useNavigate();
  const { addAccount } = useAccount();
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (data: RegistrationFormData) => {
    setLoading(true);
    try {
      await addAccount({
        ...data,
        email: data.email ?? data.emailAddress,
      });
      navigate("/");
      setLoading(false);
    } catch (error) {
      setLoading(false);
      throw error;
    }
  };

  return (
    <Container maxWidth="sm">
      <Box
        sx={{
          marginTop: 8,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
        }}
      >
        <Typography component="h1" variant="h3" sx={{ mb: 1, fontWeight: 600 }}>
          Quicksilver
        </Typography>
        <Typography component="h2" variant="h5" sx={{ mb: 3 }}>
          Create your account
        </Typography>

        <RegistrationForm onSubmit={handleSubmit} loading={loading} />

        <Box sx={{ mt: 2 }}>
          <Link component={RouterLink} to="/login" variant="body2">
            Already have an account? Sign in
          </Link>
        </Box>
      </Box>
    </Container>
  );
}

export default RegisterPage;
